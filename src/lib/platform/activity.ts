import 'server-only'
import type { Json } from '@/lib/db/types'
import { createAdminClient } from '@/lib/supabase/admin'
import type { HistoryEntry } from './history'

/**
 * The operator log (public.platform_activity): what operators changed on the platform (business
 * null) and about one business. Readable only through the service role, so a business's owners
 * never see it (decided 2026-12-18). Switches are logged by the SQL function that changes them, in
 * the same transaction; this is for operator moves that run partly outside the database (an offer,
 * a cancel at Stripe), logged once they are done.
 */
export async function recordOperatorActivity(businessId: string | null, actorEmail: string | null, action: string, details: Record<string, Json> = {}): Promise<void> {
  const { error } = await createAdminClient().from('platform_activity').insert({ business_id: businessId, actor_email: actorEmail, action, details })
  if (error) console.error('[operator activity]', action, error.message)
}

/**
 * The latest entries, newest first: the platform's own (`businessId: null`) or one business's.
 * Throws when the read fails, so a page never shows an empty history that isn't.
 */
export async function loadOperatorHistory(opts: { businessId: string | null; limit?: number }): Promise<HistoryEntry[]> {
  let query = createAdminClient()
    .from('platform_activity')
    .select('id, actor_email, action, details, created_at')
    .order('created_at', { ascending: false })
    .limit(opts.limit ?? 50)
  query = opts.businessId ? query.eq('business_id', opts.businessId) : query.is('business_id', null)
  const { data, error } = await query
  if (error) throw new Error(`operator history: ${error.message}`)
  return data.map((r) => ({ id: r.id, actor: r.actor_email, action: r.action, details: r.details, at: r.created_at }))
}
