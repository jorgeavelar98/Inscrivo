import 'server-only'
import { tenantUrl } from '@/lib/brand'
import type { Business } from '@/lib/businesses/model'
import { createAdminClient } from '@/lib/supabase/admin'
import { maybeOne } from '@/lib/supabase/read'
import { generateToken, hashToken, isWellFormedToken } from '@/lib/tokens'
import { payPath } from '@/lib/payments/links'

/**
 * A booking's own links (/booking/<token>): the only place that reads or issues manage tokens.
 * Only hashes are stored, so a token can't be read back: the customer's first link is
 * bookings.manage_token_hash (written when booking), and any later email, reminder or account
 * page that needs a link issues a new one in booking_links. Every token, old or new, reaches the
 * same manage and pay pages.
 */

/** Why a link was issued: an email, a signed-in customer paying from /account, a reminder */
export type LinkPurpose = 'email' | 'account' | 'reminder'

/** The business's verified primary custom domain, for links in emails. */
export async function primaryDomainOf(businessId: string): Promise<string | null> {
  const domain = await maybeOne(createAdminClient()
    .from('domains')
    .select('hostname')
    .eq('business_id', businessId)
    .eq('is_primary', true)
    .not('verified_at', 'is', null)
    .is('removed_at', null)
    .maybeSingle(), 'primary domain')
  return domain?.hostname ?? null
}

export function manageUrl(business: Pick<Business, 'slug'>, token: string, primaryDomain?: string | null): string {
  return tenantUrl(business.slug, `/booking/${token}`, primaryDomain)
}

/**
 * The booking behind a manage token, only within its own business; null for a token that opens
 * nothing. A failed read throws: callers act on null (not found, a new hold released).
 */
export async function bookingIdForToken(businessId: string, token: string): Promise<string | null> {
  if (!isWellFormedToken(token)) return null
  const hash = hashToken(token)
  const db = createAdminClient()
  const first = await maybeOne(db.from('bookings').select('id').eq('business_id', businessId).eq('manage_token_hash', hash).maybeSingle(), 'booking for token')
  if (first) return first.id
  const issued = await maybeOne(db.from('booking_links').select('booking_id').eq('business_id', businessId).eq('token_hash', hash).maybeSingle(), 'booking link for token')
  return issued?.booking_id ?? null
}

/** A new manage token for a booking (only its hash is stored). */
export async function issueManageToken(businessId: string, bookingId: string, purpose: LinkPurpose): Promise<string> {
  const token = generateToken()
  const { error } = await createAdminClient().from('booking_links').insert({ business_id: businessId, booking_id: bookingId, token_hash: hashToken(token), purpose })
  if (error) throw new Error(`issue manage link: ${error.message}`)
  return token
}

export interface ManageLink {
  token: string
  /** The booking's own page */
  url: string
  /** Where its deposit is paid by card */
  payUrl: string
}

/**
 * A booking's links on the business's site (its custom domain when it has one): with the token
 * the caller already has (the customer's own, on the booking and pay pages), or a new one.
 */
export async function manageLink(business: Pick<Business, 'id' | 'slug'>, bookingId: string, opts: { token?: string | null; purpose: LinkPurpose }): Promise<ManageLink> {
  const [token, domain] = await Promise.all([opts.token ?? issueManageToken(business.id, bookingId, opts.purpose), primaryDomainOf(business.id)])
  return { token, url: manageUrl(business, token, domain), payUrl: tenantUrl(business.slug, payPath(token), domain) }
}
