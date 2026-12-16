import 'server-only'
import type { Business } from '@/lib/businesses/model'
import { followUp, type OnFailure } from '@/lib/follow-up'
import type { DashboardBooking } from './dashboard'
import { bookingEmailJob, sendBookingEmails } from './email-jobs'
import type { StatusEmailKind } from './emails'
import type { BookingStatus } from './status'

/**
 * What a booking's own changes email: the "placed" emails and the customer's status emails. Each
 * trigger queues its emails in the outbox (src/lib/booking/email-jobs.ts) and sends them at once;
 * one that doesn't go out now is retried by the tick until it does, is given up, or stops being
 * true. Queueing is the only step that can fail the trigger, and only from a Stripe event
 * (`onFailure: 'throw'`, retried with the event); after a request it is logged (followUp).
 */

/**
 * The "placed" emails: the customer's confirmation or request, and the owner's alert. Sent right
 * after booking, or, for a booking held for a card deposit, once the deposit is paid (so an
 * abandoned hold never sends a confirmation). Each goes out once, wherever it is triggered from
 * (submit, pay page, webhook, tick).
 */
export async function notifyBookingPlaced(opts: { businessId: string; bookingId: string; token?: string | null; onFailure?: OnFailure }): Promise<void> {
  const jobs = [
    bookingEmailJob(opts.businessId, opts.bookingId, 'customer_placed'),
    bookingEmailJob(opts.businessId, opts.bookingId, 'owner_new_booking'),
  ]
  await followUp('placed emails', () => sendBookingEmails(jobs, { token: opts.token }), null, opts.onFailure)
}

/**
 * The customer's email for a status change (statusEmailFor: confirmed, ready, updated, declined,
 * canceled), whoever made it: the business, or a payment that confirmed the booking. Like every
 * customer email, it is written in the language they booked in (email-jobs.ts). `status` is the status it
 * announces: a retry after the booking moved on is dropped. `occurrence` tells changes of one kind
 * apart (the audit length after an owner's change, the payment's id), so each sends its own email
 * while a repeat of the same change sends once. Returns whether it went out now.
 */
export async function notifyStatusChange(opts: {
  business: Pick<Business, 'id'>
  booking: Pick<DashboardBooking, 'id' | 'customer'>
  kind: StatusEmailKind
  occurrence: number | string
  status: BookingStatus
  message?: string | null
  token?: string | null
  onFailure?: OnFailure
}): Promise<boolean> {
  if (!opts.booking.customer.email) return false
  const job = bookingEmailJob(opts.business.id, opts.booking.id, `status_${opts.kind}`, {
    occurrence: opts.occurrence,
    params: { status: opts.status, message: opts.message ?? null },
  })
  const sent = await followUp(`status email ${opts.kind}`, () => sendBookingEmails([job], { token: opts.token }), null, opts.onFailure)
  return sent?.get(job.key) === 'sent'
}
