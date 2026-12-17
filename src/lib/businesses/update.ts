import 'server-only'
import type { BusinessContext } from '@/lib/auth/access'
import { ActionError } from '@/lib/actions'
import { expireBusiness } from '@/lib/cache'
import { createAdminClient } from '@/lib/supabase/admin'
import { closeUnpayableSessions } from '@/lib/payments/checkout'
import type { TablesUpdate } from '@/lib/db/types'

/**
 * Every address a business answers on, for cache expiry. Every domain the business has ever had
 * (not just verified or live ones): a negative lookup is cached too, so adding or removing one
 * must still flush it, or the dashboard's own change can be invisible for up to an hour.
 */
export async function businessAddresses(businessId: string, slug: string): Promise<string[]> {
  const { data } = await createAdminClient().from('domains').select('hostname').eq('business_id', businessId).eq('kind', 'custom')
  return [slug, ...(data ?? []).map((d) => d.hostname)]
}

/**
 * Writes through `ctx.db` (the member's own session, so RLS's is_business_editor applies on top of
 * the permission check; the service role for an operator), then expires the tenant site's cache.
 * A change to the booking rules (cards turned off, a deposit changed) re-checks the business's open
 * card sessions at once, so none stays payable after the business stopped taking it (a follow-up:
 * it never fails the save, and the tick checks them too).
 */
export async function updateBusiness(ctx: BusinessContext, values: TablesUpdate<'businesses'>) {
  const { id, slug } = ctx.business
  const { error, count } = await ctx.db.from('businesses').update(values, { count: 'exact' }).eq('id', id)
  if (error) throw new Error(`update business: ${error.message}`)
  if (!count) throw new ActionError('forbidden')
  expireBusiness(id, await businessAddresses(id, slug))
  if (values.booking_settings !== undefined) await closeUnpayableSessions(ctx.business)
}
