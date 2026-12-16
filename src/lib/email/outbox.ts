import 'server-only'
import type { Json, Tables } from '@/lib/db/types'
import { tickDeadline } from '@/lib/cron'
import { createAdminClient } from '@/lib/supabase/admin'
import { backoffAt } from '@/lib/retry'
import { sendEmail, type OutgoingEmail } from './send'

/**
 * Emails that must reach someone, sent at least once whatever fails (migration
 * 20261215212248_email_outbox). A trigger queues each email (queueEmail) under its idempotency
 * key, with what its builder needs (`params`: never a secret; a manage token travels only in
 * `hints`, in memory, for the first try). Whoever is there delivers it: the request at once
 * (deliverEmail), or the scheduled tick (deliverDueEmails). Each delivery claims the row first, so
 * two senders never both send. Then it ends one of four ways:
 * - sent;
 * - not sent, retried with backoff (a builder that threw, a send that failed, a claim abandoned
 *   mid-send), and given up after MAX_EMAIL_ATTEMPTS;
 * - refused for good (the provider rejected the message, or no email service here);
 * - skipped: the builder found it no longer true (a "confirmed" email for a booking since canceled).
 * Sign-in codes and team invites don't come here: the person is waiting on screen for them.
 */

export type OutboxRow = Tables<'notification_log'>

export interface EmailJob {
  businessId: string
  bookingId: string | null
  kind: string
  /** notification_log.idempotency_key: one email per key, however often it is queued */
  key: string
  params?: Record<string, Json | undefined>
}

/** Builds a queued email as it should go out now; null when it no longer applies. Throws to retry later. */
export type EmailBuilder<Hints> = (row: OutboxRow, hints: Hints | undefined) => Promise<OutgoingEmail | null>

/** sent; queued (it goes out on a later try); skipped (no longer true, or refused for good); busy (sent already, being sent, or waiting for its next try) */
export type Delivery = 'sent' | 'queued' | 'skipped' | 'busy'

export const MAX_EMAIL_ATTEMPTS = 12
const RETRY_BASE_MIN = 1
const RETRY_MAX_MIN = 60
const BATCH = 50

/**
 * Queues each job once (an existing key is left as it is) and returns the keys queued by this call,
 * so a caller that asks again and again (the reminder tick) sends only what is new. Throws if the
 * database refuses.
 */
export async function queueEmails(jobs: readonly EmailJob[]): Promise<string[]> {
  if (!jobs.length) return []
  const { data, error } = await createAdminClient()
    .from('notification_log')
    .upsert(
      jobs.map((j) => ({ business_id: j.businessId, booking_id: j.bookingId, kind: j.kind, channel: 'email', idempotency_key: j.key, params: (j.params ?? {}) as NonNullable<Json> })),
      { onConflict: 'idempotency_key', ignoreDuplicates: true },
    )
    .select('idempotency_key')
  if (error) throw new Error(`queue emails: ${error.message}`)
  return (data ?? []).map((r) => r.idempotency_key)
}

/** Sends the queued email now if it is due and nobody else holds it. Never throws: what fails stays queued. */
export async function deliverEmail<Hints>(key: string, build: EmailBuilder<Hints>, hints?: Hints): Promise<Delivery> {
  try {
    const { data, error } = await createAdminClient().rpc('claim_email', { p_key: key })
    if (error) throw new Error(`claim email: ${error.message}`)
    const row = (data as OutboxRow[] | null)?.[0]
    if (!row) return 'busy'
    return await deliverClaimed(row, build, hints)
  } catch (error) {
    // The row is still queued (or its claim is taken over later): the tick sends it
    console.error('[outbox] deliver', key, error instanceof Error ? error.message : error)
    return 'queued'
  }
}

/** The tick's step: every due email (failed before, or never delivered by its request), one at a time. */
export async function deliverDueEmails<Hints>(build: EmailBuilder<Hints>, opts: { deadline?: Date } = {}): Promise<Record<Delivery, number>> {
  const deadline = opts.deadline ?? tickDeadline()
  const counts: Record<Delivery, number> = { sent: 0, queued: 0, skipped: 0, busy: 0 }
  // Claimed one at a time until the deadline, so none waits out a claim this run never got to.
  // Every row a claim returns is delivered: claim_due_emails can return more than its limit
  let handled = 0
  while (handled < BATCH && Date.now() < deadline.getTime()) {
    const { data, error } = await createAdminClient().rpc('claim_due_emails', { p_limit: 1 })
    if (error) throw new Error(`claim due emails: ${error.message}`)
    const rows = (data as OutboxRow[] | null) ?? []
    if (!rows.length) break
    for (const row of rows) {
      handled++
      try {
        counts[await deliverClaimed(row, build, undefined)]++
      } catch (e) {
        // Its claim is taken over once abandoned
        console.error('[outbox] deliver', row.idempotency_key, e instanceof Error ? e.message : e)
        counts.queued++
      }
    }
  }
  return counts
}

async function deliverClaimed<Hints>(row: OutboxRow, build: EmailBuilder<Hints>, hints: Hints | undefined): Promise<Delivery> {
  let email: OutgoingEmail | null
  try {
    email = await build(row, hints)
  } catch (error) {
    return retryLater(row, `build: ${error instanceof Error ? error.message : String(error)}`)
  }
  if (!email) {
    await finish(row, { given_up_at: new Date().toISOString(), next_attempt_at: null, error: 'skipped' })
    return 'skipped'
  }
  const { sent, permanent } = await sendEmail(email)
  if (sent) {
    await finish(row, { sent_at: new Date().toISOString(), next_attempt_at: null, recipient: email.to, error: null })
    return 'sent'
  }
  if (permanent) {
    await finish(row, { given_up_at: new Date().toISOString(), next_attempt_at: null, recipient: email.to, error: 'refused' })
    return 'skipped'
  }
  return retryLater(row, 'not sent', email.to)
}

async function retryLater(row: OutboxRow, reason: string, recipient?: string): Promise<Delivery> {
  const now = new Date()
  if (row.attempts >= MAX_EMAIL_ATTEMPTS) {
    console.error(`[outbox] giving up on ${row.idempotency_key} after ${row.attempts} attempts: ${reason}`)
    await finish(row, { given_up_at: now.toISOString(), next_attempt_at: null, error: reason, ...(recipient ? { recipient } : {}) })
    return 'skipped'
  }
  const next = backoffAt({ attempts: row.attempts, now, baseMin: RETRY_BASE_MIN, maxMin: RETRY_MAX_MIN })
  await finish(row, { next_attempt_at: next.toISOString(), error: reason, ...(recipient ? { recipient } : {}) })
  return 'queued'
}

/** Records how a delivery ended and lets go of the claim, only while this delivery still holds it. */
async function finish(row: OutboxRow, patch: Partial<OutboxRow>): Promise<void> {
  const { error } = await createAdminClient()
    .from('notification_log')
    .update({ ...patch, claimed_at: null })
    .eq('id', row.id)
    .eq('claimed_at', row.claimed_at!)
  // Unrecorded, the claim is taken over once abandoned (a sent email may then go out twice: at
  // least once is the promise)
  if (error) throw new Error(`finish email: ${error.message}`)
}
