import 'server-only'
import { drainClaimed, tickDeadline } from '@/lib/cron'
import { createAdminClient } from '@/lib/supabase/admin'
import { backoffAt } from '@/lib/retry'
import { getStripe, stripeErrorSummary } from '@/lib/payments/stripe'
import { getPlatformSettingsNow } from '@/lib/platform/settings'
import { syncSubscription } from './sync'
import { announceBilling } from './notify'

/**
 * The tick's billing step (/api/cron/tick), three jobs, each idempotent:
 * 1. Locks: sync_billing_locks locks every subscribed business whose overdue payment has run out
 *    its lockout days, and lifts a lock that no longer applies. One set-based statement, whose own
 *    triggers mark each changed business as needing announcing.
 * 2. Announcements: every business the database marked (a lock on or off, a state change, a
 *    subscription that moved) is told what its state calls for — cached pages, emails, card pages
 *    closed. Claimed a small page at a time with a lease (drainClaimed), each claimed row tried,
 *    bounded by the run's deadline; rows it doesn't reach stay due and come first next time.
 * 3. Subscriptions no event has touched for a while (a lost webhook) are read again from Stripe,
 *    oldest due first. Each one's next read is pushed back with backoff before it is worked on, so
 *    one that fails (or is cut short by the deadline) waits behind the others.
 * Events themselves are replayed by the payment tick (they share the event inbox).
 */
const BATCH = 50
/** Businesses announced per claim: each may call Stripe, so a page past the deadline stays short */
export const ANNOUNCE_PAGE = 10
export const RECONCILE_BASE_MIN = 10
export const RECONCILE_MAX_MIN = 6 * 60
export const ANNOUNCE_BASE_MIN = 5
export const ANNOUNCE_MAX_MIN = 6 * 60
/** After this many tries since the last change, a business's announcement is given up on */
export const MAX_ANNOUNCE_ATTEMPTS = 8
const ANNOUNCE_LEASE = '10 minutes'

export interface BillingTickResult {
  locked: number
  unlocked: number
  announced: Record<string, number>
  reconciled: Record<string, number>
}

export async function runBillingTick(now = new Date(), opts: { deadline?: Date } = {}): Promise<BillingTickResult> {
  const deadline = opts.deadline ?? tickDeadline()
  const result: BillingTickResult = { locked: 0, unlocked: 0, announced: {}, reconciled: {} }
  const errors: string[] = []

  try {
    const changed = await syncLocks(now)
    result.locked = changed.locked
    result.unlocked = changed.unlocked
  } catch (error) {
    errors.push(error instanceof Error ? error.message : String(error))
  }

  // Runs whatever the lock pass did: the queue holds everything marked since the last run too
  try {
    result.announced = await announceDueBilling(now, deadline)
  } catch (error) {
    errors.push(error instanceof Error ? error.message : String(error))
  }

  const handle = getStripe()
  if (handle) {
    try {
      result.reconciled = await reconcileSubscriptions(handle, now, deadline)
    } catch (error) {
      errors.push(error instanceof Error ? error.message : String(error))
    }
  }
  // Every job ran; one that failed fails the step, so the route reports it
  if (errors.length) throw new Error(errors.join('; '))
  return result
}

/**
 * Locks every subscribed business whose overdue payment has run out its lockout days, and lifts a
 * lock that no longer applies (sync_billing_locks decides, from the dates and the days in force
 * now). One statement: it logs each change and marks each changed business for announcing itself,
 * so nothing is left to a caller that might not finish. Called by the tick, and by an operator
 * changing the days — for one business when it is one business's days that changed.
 */
export async function syncLocks(now = new Date(), businessId: string | null = null): Promise<{ locked: number; unlocked: number }> {
  const { data, error } = await createAdminClient().rpc('sync_billing_locks', { p_now: now.toISOString(), p_business: businessId ?? undefined })
  if (error) throw new Error(`sync billing locks: ${error.message}`)
  const counts = { locked: 0, unlocked: 0 }
  for (const change of data ?? []) {
    if (change.locked) counts.locked++
    else counts.unlocked++
  }
  return counts
}

/**
 * Drains the announce queue (business_billing.announce_due_at, marked by the triggers in
 * 20261217110000_billing_announce.sql), a page at a time (drainClaimed). The claim leases each
 * row forward and counts an attempt, so two runs never announce the same business; every claimed
 * row is tried, so the attempts are real tries. A failure is pushed back with backoff, and a row
 * nothing can fix is given up on after MAX_ANNOUNCE_ATTEMPTS — until the next real change marks
 * it again, which resets its attempts.
 */
export async function announceDueBilling(now: Date, deadline: Date): Promise<Record<string, number>> {
  const db = createAdminClient()
  const counts: Record<string, number> = {}
  const count = (key: string) => {
    counts[key] = (counts[key] ?? 0) + 1
  }
  const { billingLivemode } = await getPlatformSettingsNow()

  type Claimed = { business_id: string; revision: number; attempts: number }
  await drainClaimed<Claimed>({
    deadline,
    page: ANNOUNCE_PAGE,
    claim: async (limit) => {
      const { data, error } = await db.rpc('claim_due_announcements', { p_now: now.toISOString(), p_limit: limit, p_lease: ANNOUNCE_LEASE })
      if (error) throw new Error(`claim announcements: ${error.message}`)
      return (data ?? []).map((r) => ({ business_id: r.business_id, revision: Number(r.revision), attempts: r.attempts }))
    },
    work: async (rows) => {
      const schedule: { business_id: string; revision: number; due_at: string | null; attempts: number }[] = []
      for (const row of rows) {
        try {
          // The tick retries this row, so a follow-up that fails fails it
          await announceBilling(row.business_id, { livemode: billingLivemode, onFailure: 'throw' })
          schedule.push({ business_id: row.business_id, revision: row.revision, due_at: null, attempts: 0 })
          count('announced')
        } catch (err) {
          console.error('[tick] billing announce', row.business_id, err instanceof Error ? err.message : err)
          if (row.attempts >= MAX_ANNOUNCE_ATTEMPTS) {
            schedule.push({ business_id: row.business_id, revision: row.revision, due_at: null, attempts: row.attempts })
            count('given_up')
          } else {
            const next = backoffAt({ attempts: row.attempts, now, baseMin: ANNOUNCE_BASE_MIN, maxMin: ANNOUNCE_MAX_MIN })
            schedule.push({ business_id: row.business_id, revision: row.revision, due_at: next.toISOString(), attempts: row.attempts })
            count('failed')
          }
        }
      }
      // Written only for rows nothing marked again since the claim: one that changed meanwhile stays due
      const { error } = await db.rpc('schedule_announcements', { p: schedule })
      if (error) throw new Error(`schedule announcements: ${error.message}`)
    },
  })
  return counts
}

async function reconcileSubscriptions(handle: NonNullable<ReturnType<typeof getStripe>>, now: Date, deadline: Date): Promise<Record<string, number>> {
  const db = createAdminClient()
  const { data, error } = await db
    .from('billing_subscriptions')
    .select('id, stripe_subscription_id, reconcile_attempts')
    .eq('livemode', handle.config.livemode)
    .not('status', 'in', '(canceled,incomplete_expired)')
    .lte('reconcile_after', now.toISOString())
    .order('reconcile_after', { ascending: true })
    .limit(BATCH)
  if (error) throw new Error(`due subscriptions: ${error.message}`)
  const counts: Record<string, number> = {}
  for (const row of data ?? []) {
    if (Date.now() >= deadline.getTime()) {
      counts.deferred = (counts.deferred ?? 0) + 1
      continue
    }
    const attempts = row.reconcile_attempts + 1
    // Pushed back first: a read that fails or is cut short waits behind the others. A read that
    // succeeds stores its own next time (record_subscription).
    await db
      .from('billing_subscriptions')
      .update({ reconcile_attempts: attempts, reconcile_after: backoffAt({ attempts, now, baseMin: RECONCILE_BASE_MIN, maxMin: RECONCILE_MAX_MIN }).toISOString() })
      .eq('id', row.id)
    let outcome: string
    try {
      // Retried by this step's own backoff, and the row the triggers marked is announced by step 2
      outcome = await syncSubscription(handle, row.stripe_subscription_id, { onFailure: 'throw' })
    } catch (err) {
      console.error('[tick] billing', row.stripe_subscription_id, stripeErrorSummary(err))
      outcome = 'error'
    }
    counts[outcome] = (counts[outcome] ?? 0) + 1
  }
  return counts
}
