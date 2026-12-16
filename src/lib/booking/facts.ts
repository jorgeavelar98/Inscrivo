import 'server-only'
import { createAdminClient } from '@/lib/supabase/admin'
import { PLATFORM, appUrl } from '@/lib/brand'
import type { Business } from '@/lib/businesses/model'
import { cardDepositsAvailable } from '@/lib/payments/deposit'
import { bookingEmailFacts, type BookingEmailFacts } from './emails'
import { emailDeposit } from './deposit-facts'
import { manageLink, type LinkPurpose } from './links'
import type { DashboardBooking } from './dashboard'

/**
 * What booking emails say, read from the booking: the one place email facts are built (every
 * email in src/lib/booking/email-jobs.ts), and who the owner's emails go to.
 */

export function ownerAddress(business: Business): string | null {
  return business.bookingSettings.notifyOwnerEmail ?? business.contact.email ?? null
}

export function dashboardUrl(business: Business, f: BookingEmailFacts): string {
  return appUrl(`/${business.slug}/${f.order ? 'orders' : 'bookings'}`)
}

/**
 * A booking or order as every email describes it, read as it is when the email is built: the one
 * place email facts are built, for placed, status, payment and refund emails alike. The deposit
 * comes from emailDeposit (so card is offered exactly when the pay page would take it), and the
 * booking's link from manageLink: the customer's own token when the sender has it (the first try,
 * in memory), otherwise a new one. Owner-only emails pass `withLink: false`.
 */
export async function bookingFacts(business: Business, booking: DashboardBooking, opts: { token?: string | null; withLink?: boolean; purpose?: LinkPurpose } = {}): Promise<BookingEmailFacts> {
  const [link, cardAvailable, providers] = await Promise.all([
    // Only customer emails carry the link: none is issued for owner-only emails or a customer without an email
    booking.customer.email && opts.withLink !== false ? manageLink(business, booking.id, { token: opts.token, purpose: opts.purpose ?? 'email' }) : null,
    cardDepositsAvailable(business),
    // A solo provider isn't named anywhere, so the emails don't name them either
    booking.type === 'appointment' ? staffCount(business.id) : 0,
  ])
  return bookingEmailFacts(business, booking, {
    platformName: PLATFORM.name,
    staffName: providers > 1 ? booking.staffName : null,
    manageUrl: link?.url ?? null,
    deposit: emailDeposit({ booking, settings: business.bookingSettings, cardAvailable, payUrl: link?.payUrl ?? null }),
  })
}

async function staffCount(businessId: string): Promise<number> {
  const { count, error } = await createAdminClient().from('staff').select('id', { count: 'exact', head: true }).eq('business_id', businessId).eq('is_active', true)
  // A failed read would leave a provider unnamed in an email that can't be taken back: retry instead
  if (error) throw new Error(`count staff: ${error.message}`)
  return count ?? 0
}
