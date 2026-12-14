import 'server-only'
import { createAdminClient } from '@/lib/supabase/admin'
import { PLATFORM, appUrl, tenantUrl } from '@/lib/brand'
import { mediaUrl } from '@/lib/media'
import { renderEmail } from '@/lib/email/render'
import { sendEmail } from '@/lib/email/send'
import { messages } from '@/lib/i18n/messages'
import type { Locale } from '@/lib/i18n/locale'
import type { Business } from '@/lib/businesses/model'
import { customerPlacedEmail, ownerNewBookingEmail, statusEmail, type BookingEmailFacts, type BuiltEmail, type StatusEmailKind } from './emails'

/**
 * Sends booking emails once each: a notification_log row with a unique idempotency key is
 * claimed before sending, so a retry or a double submit can't email twice. Best effort: a failed
 * send is recorded on the row and never fails the booking.
 */
async function sendOnce(opts: {
  business: Business
  bookingId: string
  kind: string
  /** Tells apart emails of the same kind for one booking (e.g. confirmed again after a reopen) */
  occurrence?: number
  to: string
  email: BuiltEmail
  replyTo?: string | null
}): Promise<boolean> {
  const db = createAdminClient()
  const { data: claimed, error } = await db
    .from('notification_log')
    .insert({ business_id: opts.business.id, booking_id: opts.bookingId, kind: opts.kind, channel: 'email', recipient: opts.to, idempotency_key: `${opts.kind}:${opts.bookingId}${opts.occurrence ? `:${opts.occurrence}` : ''}` })
    .select('id')
    .single()
  if (error) {
    if (error.code !== '23505') console.error('[booking email] log', error.message)
    return false
  }
  const { business } = opts
  const { html, text } = renderEmail({ name: business.name, logoUrl: mediaUrl(business.brand.logo), color: business.brand.palette.primary }, opts.email.content)
  const { sent } = await sendEmail({ to: opts.to, subject: opts.email.subject, html, text, businessName: business.name, replyTo: opts.replyTo ?? undefined })
  await db.from('notification_log').update(sent ? { sent_at: new Date().toISOString() } : { error: 'not sent' }).eq('id', claimed.id)
  return sent
}

export function ownerAddress(business: Business): string | null {
  return business.bookingSettings.notifyOwnerEmail ?? business.contact.email ?? null
}

export function manageUrl(business: Business, token: string, primaryDomain?: string | null): string {
  return tenantUrl(business.slug, `/booking/${token}`, primaryDomain)
}

/** Right after a booking is placed: the customer's confirmation or request email, and the owner's alert. */
export async function notifyBookingPlaced(opts: { business: Business; bookingId: string; facts: Omit<BookingEmailFacts, 'platformName'>; customerLocale: Locale; fileLabel?: (value: string) => string }) {
  const { business, bookingId, customerLocale } = opts
  const facts: BookingEmailFacts = { ...opts.facts, platformName: PLATFORM.name }
  const owner = ownerAddress(business)
  const jobs: Promise<boolean>[] = []
  if (facts.customer.email) {
    jobs.push(sendOnce({ business, bookingId, kind: 'customer_placed', to: facts.customer.email, email: customerPlacedEmail(messages[customerLocale], customerLocale, facts), replyTo: business.contact.email }))
  }
  if (owner) {
    const m = messages[business.locale]
    const ownerFacts = { ...facts, answers: facts.answers.map((a) => (a.value.includes('/intake/') ? { ...a, value: m.bookingEmail.ownerFile } : a)) }
    jobs.push(sendOnce({ business, bookingId, kind: 'owner_new_booking', to: owner, email: ownerNewBookingEmail(m, business.locale, ownerFacts, appUrl(`/${business.slug}/${facts.order ? 'orders' : 'bookings'}`)), replyTo: facts.customer.email }))
  }
  await Promise.all(jobs)
}

/**
 * After the business confirms, marks ready, declines or cancels (the customer's language isn't stored, so the
 * business's is used). `transition` is the booking's audit length after the change, so each status
 * change sends its own email while a retry of the same change still sends once.
 */
export async function notifyStatusChange(opts: { business: Business; bookingId: string; transition: number; facts: Omit<BookingEmailFacts, 'platformName'>; kind: StatusEmailKind; message?: string | null }) {
  const { business, bookingId, kind } = opts
  if (!opts.facts.customer.email) return false
  const facts: BookingEmailFacts = { ...opts.facts, platformName: PLATFORM.name }
  const email = statusEmail(messages[business.locale], business.locale, facts, kind, { message: opts.message, bookUrl: tenantUrl(business.slug, opts.facts.order ? '/order' : '/book') })
  return sendOnce({ business, bookingId, kind: `status_${kind}`, occurrence: opts.transition, to: facts.customer.email!, email, replyTo: business.contact.email })
}
