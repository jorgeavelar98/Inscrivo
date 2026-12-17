'use server'

import { z } from 'zod'
import { requireBusinessAccess } from '@/lib/auth/access'
import { ActionError, parseInput, runAction } from '@/lib/actions'
import { actorOf, recordActivity } from '@/lib/activity'
import { updateBusiness } from '@/lib/businesses/update'
import { expireBusiness } from '@/lib/cache'
import { pickupRulesSchema, planWindowSave, toWallTime, windowsSchema, type StoredWindow } from './model'

const saveWindowsSchema = z.object({ businessId: z.string().uuid(), windows: windowsSchema })

/**
 * Pickup times → saves the weekly windows. Windows that orders point at are deactivated rather
 * than deleted, so those orders keep their pickup time and still count toward its capacity.
 */
export async function savePickupWindows(input: unknown) {
  return runAction(async () => {
    const { businessId, windows } = parseInput(saveWindowsSchema, input)
    const ctx = await requireBusinessAccess(businessId, { feature: 'pickup' })
    const stored = await ctx.db.from('pickup_windows').select('id, weekday, start_time, end_time, capacity, is_active').eq('business_id', businessId)
    if (stored.error) throw new Error(`pickup windows: ${stored.error.message}`)
    const current: StoredWindow[] = stored.data.map((w) => ({ id: w.id, weekday: w.weekday, start: toWallTime(w.start_time), end: toWallTime(w.end_time), capacity: w.capacity, isActive: w.is_active }))
    // Only windows being taken away matter: one "any order uses it?" check each, so the answer
    // never depends on how many orders the business has (a list of them would be cut at 1000 rows)
    const kept = new Set(windows.flatMap((w) => (w.id ? [w.id] : [])))
    const leaving = current.filter((w) => !kept.has(w.id)).map((w) => w.id)
    const checks = await Promise.all(
      leaving.map((id) => ctx.db.from('bookings').select('id', { count: 'exact', head: true }).eq('business_id', businessId).eq('pickup_window_id', id)),
    )
    const failed = checks.find((c) => c.error)
    if (failed) throw new Error(`pickup windows in use: ${failed.error?.message}`)
    const referenced = new Set(leaving.filter((_, i) => (checks[i].count ?? 0) > 0))
    const plan = planWindowSave(current, windows, referenced)
    if ('error' in plan) throw new ActionError('not_found')

    const row = (w: { weekday: number; start: string; end: string; capacity: number | null }) => ({ weekday: w.weekday, start_time: w.start, end_time: w.end, capacity: w.capacity, is_active: true })
    // Deactivate and delete first, so a moved window never overlaps its old self mid-save
    if (plan.deactivate.length) {
      const { error } = await ctx.db.from('pickup_windows').update({ is_active: false }).eq('business_id', businessId).in('id', plan.deactivate)
      if (error) throw new Error(`deactivate windows: ${error.message}`)
    }
    if (plan.remove.length) {
      const { error } = await ctx.db.from('pickup_windows').delete().eq('business_id', businessId).in('id', plan.remove)
      if (error) throw new Error(`delete windows: ${error.message}`)
    }
    for (const w of plan.update) {
      const { error } = await ctx.db.from('pickup_windows').update(row(w)).eq('business_id', businessId).eq('id', w.id)
      if (error) throw new Error(`update window: ${error.message}`)
    }
    if (plan.insert.length) {
      const { error } = await ctx.db.from('pickup_windows').insert(plan.insert.map((w) => ({ business_id: businessId, ...row(w) })))
      if (error) throw new Error(`insert windows: ${error.message}`)
    }
    expireBusiness(businessId)
    await recordActivity(businessId, actorOf(ctx), 'pickup.windows', {
      added: plan.insert.length, changed: plan.update.length, removed: plan.remove.length, deactivated: plan.deactivate.length,
    })
    return null
  })
}

const saveRulesSchema = z.object({ businessId: z.string().uuid(), rules: pickupRulesSchema })

/** Pickup times → lead time and how far ahead customers can order (in booking_settings). */
export async function savePickupRules(input: unknown) {
  return runAction(async () => {
    const { businessId, rules } = parseInput(saveRulesSchema, input)
    const ctx = await requireBusinessAccess(businessId, { feature: 'pickup' })
    const before = ctx.business.bookingSettings
    await updateBusiness(ctx, { booking_settings: { ...before, ...rules } })
    await recordActivity(businessId, actorOf(ctx), 'pickup.rules', {
      leadTimeMin: rules.preorderLeadTimeMin, maxDaysAhead: rules.preorderMaxDaysAhead,
    })
    return null
  })
}
