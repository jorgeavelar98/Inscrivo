import 'server-only'
import { createAdminClient } from '@/lib/supabase/admin'
import { BUSINESS_COLUMNS, toBusiness, type Business, type BusinessRow } from './model'

/**
 * A business by id, whatever its status or plan, read with the service role. For server work about
 * something that already happened (an email about a refund, a dispute or a status change; a card
 * session to settle), which must not stop because the business was suspended or changed plans
 * since. Throws when the read fails, so an outage is never mistaken for a business that is gone;
 * null only when there is no such business. Pages and the booking flow use loadBookableBusiness.
 */
export async function loadBusiness(id: string): Promise<Business | null> {
  const { data, error } = await createAdminClient().from('businesses').select(BUSINESS_COLUMNS).eq('id', id).maybeSingle<BusinessRow>()
  if (error) throw new Error(`load business: ${error.message}`)
  return data ? toBusiness(data) : null
}
