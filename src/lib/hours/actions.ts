'use server'

import { z } from 'zod'
import { requireBusinessAccess } from '@/lib/auth/access'
import { ActionError, check, parseInput, runAction } from '@/lib/actions'
import { expireBusiness } from '@/lib/cache'
import { actorOf, recordActivity } from '@/lib/activity'
import type { Json } from '@/lib/db/types'
import { closureFromRow, closureInputSchema, closureInterval, rowsFromWeek, weekHoursSchema, type Closure } from './model'

const saveHoursSchema = z.object({ businessId: z.string().uuid(), week: weekHoursSchema })

/** Replaces the business's opening hours (one RPC, so a failed save leaves the old week). */
export async function saveBusinessHours(input: unknown) {
  return runAction(async () => {
    const { businessId, week } = parseInput(saveHoursSchema, input)
    const ctx = await requireBusinessAccess(businessId, 'hours:write')
    const rows = rowsFromWeek(week)
    // Plain objects of strings and numbers; the interface just lacks Json's index signature
    const pRows = rows.map((r) => ({ ...r })) satisfies Json[]
    const { error } = await ctx.db.rpc('save_business_hours', { p_business_id: businessId, p_rows: pRows })
    if (error) throw new Error(`save hours: ${error.message}`)
    expireBusiness(businessId)
    await recordActivity(businessId, actorOf(ctx), 'hours.update', { days: [...new Set(rows.map((r) => r.weekday))] })
    return null
  })
}

const addClosureSchema = z.object({ businessId: z.string().uuid(), closure: closureInputSchema })

/** Closes the whole business for one or more days (time_off with no staff member). */
export async function addClosure(input: unknown) {
  return runAction<Closure>(async () => {
    const { businessId, closure } = parseInput(addClosureSchema, input)
    const ctx = await requireBusinessAccess(businessId, 'hours:write')
    const row = check(
      await ctx.db
        .from('time_off')
        .insert({ business_id: businessId, ...closureInterval(closure, ctx.business.timezone), reason: closure.reason })
        .select('id, starts_at, ends_at, reason')
        .single(),
      'add closure',
    )
    expireBusiness(businessId)
    await recordActivity(businessId, actorOf(ctx), 'hours.closure_add', { from: closure.from, to: closure.to })
    return closureFromRow(row, ctx.business.timezone)
  })
}

const removeClosureSchema = z.object({ businessId: z.string().uuid(), id: z.string().uuid() })

export async function removeClosure(input: unknown) {
  return runAction(async () => {
    const { businessId, id } = parseInput(removeClosureSchema, input)
    const ctx = await requireBusinessAccess(businessId, 'hours:write')
    const { error, count } = await ctx.db
      .from('time_off')
      .delete({ count: 'exact' })
      .eq('id', id)
      .eq('business_id', businessId)
      .is('staff_id', null)
    if (error) throw new Error(`remove closure: ${error.message}`)
    if (!count) throw new ActionError('not_found')
    expireBusiness(businessId)
    await recordActivity(businessId, actorOf(ctx), 'hours.closure_remove', { id })
    return null
  })
}
