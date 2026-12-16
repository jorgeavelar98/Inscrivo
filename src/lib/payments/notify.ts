import 'server-only'
import { createAdminClient } from '@/lib/supabase/admin'
import { bookingEmailJob, sendBookingEmails } from '@/lib/booking/email-jobs'
import { statusEmailFor } from '@/lib/booking/manage'
import { paymentChange, type AuditEntry } from '@/lib/booking/status'
import { followUp, type OnFailure } from '@/lib/follow-up'

/**
 * Card payment emails: a deposit paid after booking (customer and owner), a refund that went
 * through (customer), and a dispute (owner). Each is queued in the outbox and sent at once; one
 * that doesn't go out now is retried by the tick (src/lib/booking/email-jobs.ts). Queueing fails
 * only a Stripe event (`onFailure: 'throw'`, retried with it); a request logs it. Emails to the
 * customer are written in the language they booked in, to the owner in the business's (email-jobs.ts).
 */

/**
 * A deposit paid by card on a booking that was already placed (pay later from the manage page).
 * When the payment also moved the booking (its audit entry: a pending request the business
 * confirms on payment), the customer gets that change's status email (statusEmailFor), which
 * shows the deposit as paid, instead of a separate "deposit received".
 */
export async function notifyDepositPaidLater(opts: { businessId: string; bookingId: string; paymentId: string; amountCents: number; token?: string | null; onFailure?: OnFailure }) {
  await followUp('deposit paid emails', async () => {
    const { data: booking, error } = await createAdminClient().from('bookings').select('audit').eq('id', opts.bookingId).maybeSingle()
    if (error) throw new Error(`load booking: ${error.message}`)
    if (!booking) return
    const moved = paymentChange((booking.audit ?? []) as unknown as AuditEntry[], opts.paymentId)
    const change = moved ? statusEmailFor(moved.from, moved.to) : null
    const job = (kind: string, occurrence: string, params: Record<string, string | number>) => bookingEmailJob(opts.businessId, opts.bookingId, kind, { occurrence, params })
    await sendBookingEmails([
      change && moved
        ? job(`status_${change}`, `payment:${opts.paymentId}`, { status: moved.to })
        : job('customer_deposit_paid', opts.paymentId, { amountCents: opts.amountCents }),
      job('owner_deposit_paid', opts.paymentId, { amountCents: opts.amountCents }),
    ], { token: opts.token })
  }, undefined, opts.onFailure)
}

/**
 * A refund that has gone through: the customer hears how much came back. Money that never made it
 * onto the booking (paid too late, or twice) gets the "your payment was refunded" wording instead.
 * Called on every settle of a refund; queued only once it succeeded (a pending refund is queued
 * when a later settle sees it succeed), and sent once.
 */
export async function notifyRefundSucceeded(refundRowId: string, onFailure: OnFailure = 'log') {
  await followUp('refund email', async () => {
    const { data: refund, error } = await createAdminClient().from('payments').select('id, business_id, booking_id, kind, status').eq('id', refundRowId).maybeSingle()
    if (error) throw new Error(`load refund: ${error.message}`)
    if (!refund || refund.kind !== 'refund' || refund.status !== 'succeeded') return
    await sendBookingEmails([bookingEmailJob(refund.business_id, refund.booking_id, 'customer_refund', { occurrence: refund.id, params: { refundId: refund.id } })])
  }, undefined, onFailure)
}

/**
 * A customer disputed a card deposit with their bank: the owner hears at once (once per dispute).
 * Called on every sync of an open dispute, so a repeat queues nothing new.
 */
export async function notifyDisputeOpened(opts: { businessId: string; bookingId: string; disputeId: string; amountCents: number; dueBy: string | null; onFailure?: OnFailure }) {
  const job = bookingEmailJob(opts.businessId, opts.bookingId, 'owner_dispute', { occurrence: opts.disputeId, params: { disputeId: opts.disputeId, amountCents: opts.amountCents, dueBy: opts.dueBy } })
  await followUp('dispute email', () => sendBookingEmails([job]), null, opts.onFailure)
}
