import 'server-only'
import { tickDeadline } from '@/lib/cron'
import { createAdminClient } from '@/lib/supabase/admin'
import { refundUnapplied, retryUnsentRefund, settleSession, type OpenSessionRow } from './checkout'
import type { StripeResourceKind } from './events'
import { nextReconcileAt } from './reconcile'
import { processStripeEvent } from './webhook-events'
import { getStripe, stripeErrorSummary, type StripeHandle } from './stripe'

/**
 * The scheduled tick's payment work (/api/cron/tick). Everything here is also done as it happens
 * (create_booking and availability ignore expired holds; the pay page and the webhook apply
 * sessions and refunds), so the tick only cleans up and catches what was missed:
 * 1. expired holds become `expired` (expire_stale_holds);
 * 2. card sessions due for a read (reconcile_after, src/lib/payments/reconcile.ts) go through
 *    settleSession: applied when paid, closed when ended, and expired at Stripe first when the
 *    booking can no longer take them (sessionPayable);
 * 3. money received but not applied that isn't all on its way back is refunded
 *    (unapplied_refunds_due), and refunds Stripe never answered are asked for again;
 * 4. Stripe events not processed yet (the handler failed, crashed or timed out) whose next
 *    attempt is due are handled again (due_stripe_events, oldest first), which reads the object
 *    each one names from Stripe; each failure pushes the event back with backoff, and one that
 *    keeps failing is given up on (src/lib/payments/webhook-events.ts).
 * Safe to run twice at once: every step is idempotent in the database, and every Stripe call
 * that moves money carries an idempotency key. So steps 2 to 4 run side by side, and one that is
 * slow (Stripe slow for some account) never holds up the others.
 *
 * No row can hold up the rows behind it: every row that is retried on its own schedule (card
 * sessions, unanswered refunds, events) gets its next attempt pushed back with backoff before it
 * is worked on, so a row whose work is cut short (an error, a crash, the function running out of
 * time) is behind the others next time. And no step starts a row past the tick's deadline
 * (tickDeadline, src/lib/cron.ts), so the tick returns inside the function limit; the rows it
 * didn't reach are still due, first in line.
 */

/** A refund set aside this long without Stripe's answer is asked for again */
export const REFUND_GRACE_MIN = 10
const BATCH = 50

export interface TickResult {
  holdsExpired: number
  sessions: Record<string, number>
  refunds: { unapplied: Record<string, number>; resent: Record<string, number> }
  events: { replayed: number; failed: number }
  stripe: boolean
}

export async function runPaymentTick(now = new Date(), opts: { deadline?: Date } = {}): Promise<TickResult> {
  const deadline = opts.deadline ?? tickDeadline()
  const admin = createAdminClient()
  const { data: expired, error } = await admin.rpc('expire_stale_holds')
  if (error) throw new Error(`expire holds: ${error.message}`)
  const result: TickResult = { holdsExpired: (expired as string[] | null)?.length ?? 0, sessions: {}, refunds: { unapplied: {}, resent: {} }, events: { replayed: 0, failed: 0 }, stripe: false }

  const handle = getStripe()
  if (!handle) return result
  result.stripe = true
  const [sessions, unapplied, resent, events] = await Promise.allSettled([
    reconcileSessions(handle, now, deadline),
    refundUnappliedDue(handle, deadline),
    resendUnansweredRefunds(handle, now, deadline),
    replayEvents(handle, deadline),
  ])
  const failed = [sessions, unapplied, resent, events].filter((r): r is PromiseRejectedResult => r.status === 'rejected')
  // Every step ran; one that failed fails the tick, so the route reports it
  if (failed.length) throw new Error(failed.map((f) => (f.reason instanceof Error ? f.reason.message : String(f.reason))).join('; '))
  const value = <T,>(r: PromiseSettledResult<T>) => (r as PromiseFulfilledResult<T>).value
  result.sessions = value(sessions)
  result.refunds = { unapplied: value(unapplied), resent: value(resent) }
  result.events = value(events)
  return result
}

/**
 * Runs `job` per row, counting outcomes; one row failing never stops the others. Rows not started
 * by the deadline are counted `deferred`: still due, they come first next time.
 */
async function eachCounted<T>(rows: readonly T[], label: (row: T) => string, job: (row: T) => Promise<string>, deadline: Date): Promise<Record<string, number>> {
  const counts: Record<string, number> = {}
  for (const row of rows) {
    if (Date.now() >= deadline.getTime()) {
      counts.deferred = (counts.deferred ?? 0) + 1
      continue
    }
    let outcome: string
    try {
      outcome = await job(row)
    } catch (err) {
      console.error('[tick]', label(row), stripeErrorSummary(err))
      outcome = 'error'
    }
    counts[outcome] = (counts[outcome] ?? 0) + 1
  }
  return counts
}

type PendingRow = OpenSessionRow & {
  reconcile_attempts: number
  bookings: { status: string; hold_expires_at: string | null } | null
  businesses: { id: string; slug: string } | null
}

/**
 * A row's next attempt, pushed back before it is worked on (nextReconcileAt: backoff, and never
 * past a running hold's end). Only while it is still pending: one settled meanwhile is done.
 */
async function pushBack(row: { id: string; reconcile_attempts: number }, holdExpiresAt: Date | null, now: Date): Promise<void> {
  const attempts = row.reconcile_attempts + 1
  const { error } = await createAdminClient()
    .from('payments')
    .update({ reconcile_attempts: attempts, reconcile_after: nextReconcileAt({ attempts, holdExpiresAt, now }).toISOString() })
    .eq('id', row.id)
    .eq('status', 'pending')
  // The work still runs: at worst the row is read again next time
  if (error) console.error('[tick] push back', row.id, error.message)
}

/**
 * Card sessions due for a read, each brought in line with its booking by settleSession (paid ones
 * applied, ended ones closed, ones the booking can no longer take expired at Stripe). Each row's
 * next read is pushed back first: one still pending afterwards (open, unreadable, or not ours to
 * apply) waits longer next time.
 */
async function reconcileSessions(handle: StripeHandle, now: Date, deadline: Date): Promise<Record<string, number>> {
  const admin = createAdminClient()
  const { data, error } = await admin
    .from('payments')
    .select('id, business_id, booking_id, stripe_checkout_session_id, stripe_account_id, amount_cents, created_at, reconcile_attempts, bookings(status, hold_expires_at), businesses(id, slug)')
    .eq('provider', 'stripe')
    .eq('kind', 'deposit')
    .eq('status', 'pending')
    .eq('livemode', handle.config.livemode)
    .lte('reconcile_after', now.toISOString())
    .order('reconcile_after', { ascending: true })
    .limit(BATCH)
  if (error) throw new Error(`pending sessions: ${error.message}`)
  const rows = (data ?? []) as unknown as PendingRow[]
  return eachCounted(rows, (row) => `session ${row.stripe_checkout_session_id ?? row.id}`, async (row) => {
    const hold = row.bookings?.status === 'awaiting_payment' && row.bookings.hold_expires_at ? new Date(row.bookings.hold_expires_at) : null
    await pushBack(row, hold, now)
    if (!row.businesses) return 'skipped'
    return (await settleSession(handle, row, { hooks: { business: row.businesses }, now })).outcome
  }, deadline)
}

type UnappliedRow = { payment_id: string; stripe_account_id: string; payment_intent_id: string; unapplied_reason: string; due_cents: number }

/** Money received but not applied whose refund failed or was never asked for: refunded now. */
async function refundUnappliedDue(handle: StripeHandle, deadline: Date): Promise<Record<string, number>> {
  const { data, error } = await createAdminClient().rpc('unapplied_refunds_due', { p_livemode: handle.config.livemode, p_limit: BATCH })
  if (error) throw new Error(`unapplied refunds: ${error.message}`)
  return eachCounted((data ?? []) as UnappliedRow[], (row) => `unapplied ${row.payment_id}`, (row) =>
    refundUnapplied(handle, { accountId: row.stripe_account_id, paymentId: row.payment_id, intentId: row.payment_intent_id, dueCents: row.due_cents, reason: row.unapplied_reason }),
  deadline)
}

type UnansweredRow = { id: string; amount_cents: number; stripe_account_id: string | null; note: string | null; refund_of: string | null }

/** Refunds set aside that Stripe never answered (a timeout, or a crash before the call): found or asked for again. */
async function resendUnansweredRefunds(handle: StripeHandle, now: Date, deadline: Date): Promise<Record<string, number>> {
  const admin = createAdminClient()
  const { data, error } = await admin
    .from('payments')
    .select('id, amount_cents, stripe_account_id, note, refund_of')
    .eq('kind', 'refund')
    .eq('status', 'pending')
    .is('stripe_refund_id', null)
    .eq('livemode', handle.config.livemode)
    .lt('created_at', new Date(now.getTime() - REFUND_GRACE_MIN * 60_000).toISOString())
    .order('created_at', { ascending: true })
    .limit(BATCH)
  if (error) throw new Error(`unanswered refunds: ${error.message}`)
  const rows = (data ?? []) as UnansweredRow[]
  const depositIds = [...new Set(rows.map((r) => r.refund_of).filter((id): id is string => Boolean(id)))]
  const intents = new Map<string, string | null>()
  if (depositIds.length) {
    const { data: deposits, error: depositError } = await admin.from('payments').select('id, stripe_payment_intent_id').in('id', depositIds)
    if (depositError) throw new Error(`refund deposits: ${depositError.message}`)
    for (const d of deposits ?? []) intents.set(d.id, d.stripe_payment_intent_id)
  }
  return eachCounted(rows, (row) => `refund ${row.id}`, async (row) => {
    const intentId = row.refund_of ? intents.get(row.refund_of) : null
    if (!intentId || !row.stripe_account_id) return 'skipped'
    return retryUnsentRefund(handle, { id: row.id, accountId: row.stripe_account_id, intentId, amountCents: row.amount_cents, note: row.note })
  }, deadline)
}

/**
 * Stripe events whose next attempt is due, handled again through the event inbox. Each claim
 * pushes its event's next attempt back first (processStripeEvent), so one cut short waits its turn.
 */
async function replayEvents(handle: StripeHandle, deadline: Date): Promise<{ replayed: number; failed: number }> {
  const { data, error } = await createAdminClient().rpc('due_stripe_events', { p_livemode: handle.config.livemode, p_limit: BATCH })
  if (error) throw new Error(`due events: ${error.message}`)
  let replayed = 0
  let failed = 0
  for (const row of data ?? []) {
    // The rest stay due, first in line next time
    if (Date.now() >= deadline.getTime()) break
    // A kind this code doesn't know fails in the sync, so the event is rescheduled, then given up on
    const result = await processStripeEvent(handle, {
      id: row.id,
      type: row.type,
      livemode: handle.config.livemode,
      account: row.account_id,
      ref: { kind: row.resource_kind as StripeResourceKind, id: row.resource_id },
    })
    if (result.status === 'done') replayed++
    else if (result.status === 'failed') failed++
  }
  return { replayed, failed }
}
