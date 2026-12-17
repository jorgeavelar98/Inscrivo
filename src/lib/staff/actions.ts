'use server'

import { z } from 'zod'
import { requireBusinessAccess, type BusinessContext } from '@/lib/auth/access'
import { ActionError, check, parseInput, runAction } from '@/lib/actions'
import { expireBusiness } from '@/lib/cache'
import { actorOf, recordActivity } from '@/lib/activity'
import { removeOrphanedMedia } from '@/lib/media/cleanup'
import { isOwnMediaPath } from '@/lib/media/paths'
import type { Json } from '@/lib/db/types'
import { closureFromRow, closureInputSchema, closureInterval, rowsFromWeek, weekHoursSchema, type Closure } from '@/lib/hours/model'
import { nextStaffColor, staffLimitReached, staffProfileSchema, wouldLeaveNobody, STAFF_LIMITS } from './model'

const businessId = z.string().uuid()
const staffId = z.string().uuid()

async function staffRows(ctx: BusinessContext) {
  return check(await ctx.db.from('staff').select('id, is_active, color, photo').eq('business_id', ctx.business.id), 'staff')
}

async function ownStaff(ctx: BusinessContext, id: string) {
  return check(await ctx.db.from('staff').select('id, name, is_active, photo').eq('business_id', ctx.business.id).eq('id', id).maybeSingle(), 'staff member')
}

const createSchema = z.object({ businessId, name: z.string().trim().min(1).max(STAFF_LIMITS.name) })

/** Adds an active staff member who offers nothing yet and works the business's hours. */
export async function createStaff(input: unknown) {
  return runAction<{ id: string }>(async () => {
    const { businessId: id, name } = parseInput(createSchema, input)
    const ctx = await requireBusinessAccess(id, { feature: 'staff' })
    const rows = await staffRows(ctx)
    if (staffLimitReached(rows.filter((r) => r.is_active).length, ctx.business.entitlements.staffCount, true)) throw new ActionError('staff_limit')
    const created = check(
      await ctx.db
        .from('staff')
        .insert({ business_id: id, name, color: nextStaffColor(rows.map((r) => r.color)), sort: rows.length })
        .select('id')
        .single(),
      'create staff',
    )
    expireBusiness(id)
    await recordActivity(id, actorOf(ctx), 'staff.create', { staffId: created.id, name })
    return { id: created.id }
  })
}

const updateSchema = z.object({ businessId, id: staffId, profile: staffProfileSchema })

export async function updateStaff(input: unknown) {
  return runAction(async () => {
    const { businessId: bizId, id, profile } = parseInput(updateSchema, input)
    const ctx = await requireBusinessAccess(bizId, { feature: 'staff' })
    const rows = await staffRows(ctx)
    const current = rows.find((r) => r.id === id)
    if (!current) throw new ActionError('not_found')
    if (profile.photo && profile.photo !== current.photo && !isOwnMediaPath(bizId, profile.photo)) throw new ActionError('invalid', 'Images must be uploaded to this business')
    if (wouldLeaveNobody(rows.map((r) => ({ id: r.id, isActive: r.is_active })), id, profile.isActive)) throw new ActionError('last_staff')
    const becomingActive = profile.isActive && !current.is_active
    if (staffLimitReached(rows.filter((r) => r.is_active).length, ctx.business.entitlements.staffCount, becomingActive)) throw new ActionError('staff_limit')

    const { error } = await ctx.db
      .from('staff')
      .update({ name: profile.name, bio: profile.bio, photo: profile.photo, color: profile.color, is_active: profile.isActive })
      .eq('id', id)
      .eq('business_id', bizId)
    if (error) throw new Error(`update staff: ${error.message}`)
    expireBusiness(bizId)
    if (current.photo !== profile.photo) await removeOrphanedMedia(ctx, [current.photo], ctx.business.site, ctx.business.brand)
    await recordActivity(bizId, actorOf(ctx), 'staff.update', { staffId: id, active: profile.isActive })
    return null
  })
}

const reorderSchema = z.object({ businessId, ids: z.array(staffId).min(1).max(500) })

export async function reorderStaff(input: unknown) {
  return runAction(async () => {
    const { businessId: id, ids } = parseInput(reorderSchema, input)
    const ctx = await requireBusinessAccess(id, { feature: 'staff' })
    const { error } = await ctx.db.rpc('reorder_staff', { p_business_id: id, p_ids: ids })
    if (error) throw new Error(`reorder staff: ${error.message}`)
    expireBusiness(id)
    return null
  })
}

const servicesSchema = z.object({ businessId, staffId, itemIds: z.array(z.string().uuid()).max(500) })

/** Sets which appointment services a staff member offers (staff_services rows). */
export async function saveStaffServices(input: unknown) {
  return runAction(async () => {
    const { businessId: bizId, staffId: sid, itemIds } = parseInput(servicesSchema, input)
    const ctx = await requireBusinessAccess(bizId, { feature: 'staff' })
    if (!(await ownStaff(ctx, sid))) throw new ActionError('not_found')
    const wanted = new Set(itemIds)
    const items = check(await ctx.db.from('catalog_items').select('id').eq('business_id', bizId).eq('booking_mode', 'appointment').is('archived_at', null), 'items')
    const known = new Set(items.map((i) => i.id))
    if ([...wanted].some((i) => !known.has(i))) throw new ActionError('invalid', 'Unknown service')

    const current = check(await ctx.db.from('staff_services').select('item_id').eq('staff_id', sid), 'staff services')
    const have = new Set(current.map((r) => r.item_id))
    // Only appointment services are edited here; rows for other items are left alone
    const remove = [...have].filter((i) => known.has(i) && !wanted.has(i))
    const add = [...wanted].filter((i) => !have.has(i))
    if (remove.length) {
      const { error } = await ctx.db.from('staff_services').delete().eq('staff_id', sid).in('item_id', remove)
      if (error) throw new Error(`staff services remove: ${error.message}`)
    }
    if (add.length) {
      const { error } = await ctx.db.from('staff_services').insert(add.map((item_id) => ({ staff_id: sid, item_id, business_id: bizId })))
      if (error) throw new Error(`staff services add: ${error.message}`)
    }
    expireBusiness(bizId)
    await recordActivity(bizId, actorOf(ctx), 'staff.services', { staffId: sid, added: add.length, removed: remove.length })
    return null
  })
}

const hoursSchema = z.object({ businessId, staffId, week: weekHoursSchema.nullable() })

/** A staff member's weekly hours; `week: null` means "works the business's opening hours". */
export async function saveStaffHours(input: unknown) {
  return runAction(async () => {
    const { businessId: bizId, staffId: sid, week } = parseInput(hoursSchema, input)
    const ctx = await requireBusinessAccess(bizId, { feature: 'staff' })
    const rows = week ? rowsFromWeek(week) : []
    // No rows is how "same as the business's hours" is stored, so an all-closed week of their own
    // would silently become business hours; leave goes in time off instead
    if (week && rows.length === 0) throw new ActionError('staff_no_hours')
    const pRows = rows.map((r) => ({ ...r })) satisfies Json[]
    const { error } = await ctx.db.rpc('save_staff_hours', { p_business_id: bizId, p_staff_id: sid, p_rows: pRows })
    if (error) {
      if (error.code === 'P0002') throw new ActionError('not_found')
      throw new Error(`save staff hours: ${error.message}`)
    }
    expireBusiness(bizId)
    await recordActivity(bizId, actorOf(ctx), 'staff.hours', { staffId: sid, sameAsBusiness: week === null })
    return null
  })
}

const addTimeOffSchema = z.object({ businessId, staffId, closure: closureInputSchema })

/** Whole days a staff member is off (time_off rows with their id). */
export async function addStaffTimeOff(input: unknown) {
  return runAction<Closure>(async () => {
    const { businessId: bizId, staffId: sid, closure } = parseInput(addTimeOffSchema, input)
    const ctx = await requireBusinessAccess(bizId, { feature: 'staff' })
    if (!(await ownStaff(ctx, sid))) throw new ActionError('not_found')
    const row = check(
      await ctx.db
        .from('time_off')
        .insert({ business_id: bizId, staff_id: sid, ...closureInterval(closure, ctx.business.timezone), reason: closure.reason })
        .select('id, starts_at, ends_at, reason')
        .single(),
      'add time off',
    )
    expireBusiness(bizId)
    await recordActivity(bizId, actorOf(ctx), 'staff.time_off_add', { staffId: sid, from: closure.from, to: closure.to })
    return closureFromRow(row, ctx.business.timezone)
  })
}

const removeTimeOffSchema = z.object({ businessId, staffId, id: z.string().uuid() })

export async function removeStaffTimeOff(input: unknown) {
  return runAction(async () => {
    const { businessId: bizId, staffId: sid, id } = parseInput(removeTimeOffSchema, input)
    const ctx = await requireBusinessAccess(bizId, { feature: 'staff' })
    const { error, count } = await ctx.db.from('time_off').delete({ count: 'exact' }).eq('id', id).eq('business_id', bizId).eq('staff_id', sid)
    if (error) throw new Error(`remove time off: ${error.message}`)
    if (!count) throw new ActionError('not_found')
    expireBusiness(bizId)
    await recordActivity(bizId, actorOf(ctx), 'staff.time_off_remove', { staffId: sid, id })
    return null
  })
}
