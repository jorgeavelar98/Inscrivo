'use server'

import { z } from 'zod'
import { requireBusinessAccess } from '@/lib/auth/access'
import { ActionError, parseInput, runAction } from '@/lib/actions'
import { actorOf, recordActivity } from '@/lib/activity'
import { getBookingOffers } from '@/lib/booking/dashboard'
import { createAdminClient } from '@/lib/supabase/admin'
import { generateToken, hashToken } from '@/lib/tokens'
import { feedUrl } from './data'

/**
 * Settings → Calendar: owners and admins (`settings:write`) make a feed URL for the business or
 * a staff member, reset it (a new URL; the old one stops), or turn it off. Members can read the
 * feeds' state, but only the server writes them (calendar_feeds has no member write policy), so
 * these write with the service role once the permission is checked. The URL is returned once:
 * only its hash is stored.
 */

const scopeInput = z.object({ businessId: z.string().uuid(), staffId: z.string().uuid().nullable() })

/** A new feed URL for the business (staffId null) or a staff member, replacing any live one. */
export async function createFeed(raw: unknown) {
  return runAction<{ url: string }>(async () => {
    const { businessId, staffId } = parseInput(scopeInput, raw)
    const ctx = await requireBusinessAccess(businessId, { feature: 'calendarFeeds' })
    const admin = createAdminClient()
    if (staffId) {
      const { data: staff } = await ctx.db.from('staff').select('id').eq('id', staffId).eq('business_id', businessId).eq('is_active', true).maybeSingle()
      if (!staff) throw new ActionError('not_found')
      // Per-staff feeds only make sense once the business takes appointments (see calendarStaffFeedsAllowed):
      // a food- or quote-only business has nothing staff-scoped to subscribe to.
      const offers = await getBookingOffers(ctx.db, businessId)
      if (!offers.appointments) throw new ActionError('not_available')
    }
    const token = generateToken()
    // One live feed per scope (calendar_feeds_one_live_idx): the old URL stops as the new one starts.
    // Two resets at once: the second one's insert meets the first's feed, and replaces it in turn
    for (let attempt = 0; attempt < 3; attempt++) {
      const revoke = admin.from('calendar_feeds').update({ revoked_at: new Date().toISOString() }).eq('business_id', businessId).is('revoked_at', null)
      const { error: revokeError } = await (staffId ? revoke.eq('staff_id', staffId) : revoke.is('staff_id', null))
      if (revokeError) throw new Error(`revoke feed: ${revokeError.message}`)
      const { error } = await admin.from('calendar_feeds').insert({ business_id: businessId, staff_id: staffId, token_hash: hashToken(token), created_by: ctx.user.id })
      if (!error) {
        await recordActivity(businessId, actorOf(ctx), 'calendar.feed_create', { staff_id: staffId })
        return { url: feedUrl(token) }
      }
      if (error.code !== '23505') throw new Error(`create feed: ${error.message}`)
    }
    throw new ActionError('conflict')
  })
}

const offInput = z.object({ businessId: z.string().uuid(), feedId: z.string().uuid() })

/** Stops a feed: its URL answers 404 from now on, and calendars drop its events. */
export async function turnOffFeed(raw: unknown) {
  return runAction(async () => {
    const { businessId, feedId } = parseInput(offInput, raw)
    const ctx = await requireBusinessAccess(businessId, { feature: 'calendarFeeds' })
    const { data, error } = await createAdminClient()
      .from('calendar_feeds')
      .update({ revoked_at: new Date().toISOString() })
      .eq('id', feedId)
      .eq('business_id', businessId)
      .is('revoked_at', null)
      .select('staff_id')
    if (error) throw new Error(`turn off feed: ${error.message}`)
    if (!data?.length) throw new ActionError('changed')
    await recordActivity(businessId, actorOf(ctx), 'calendar.feed_off', { staff_id: data[0].staff_id })
    return null
  })
}
