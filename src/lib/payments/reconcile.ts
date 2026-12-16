/**
 * When the scheduled tick reads a pending card session back from Stripe (pure, tested). Each
 * payments row carries its own `reconcile_after`, and the tick takes the rows that are due,
 * soonest first. A row still pending after a read (the session is open, or Stripe or the account
 * answers with an error) is pushed back with backoff, so it never holds up newer rows.
 */

import { backoffAt } from '@/lib/retry'

const MIN = 60_000

/** How long a hold's session gets before the tick first looks (the webhook usually comes first) */
export const SESSION_GRACE_MIN = 10
/**
 * A card session row is written before its session is created at Stripe. One still without a
 * session after this long was never handed to anyone (Stripe refused, or the server stopped in
 * between), so it is closed and the booking can start another.
 */
export const UNSTARTED_GRACE_MIN = 5
/** The first retry's wait; each later one doubles, up to MAX_BACKOFF_MIN */
export const BASE_BACKOFF_MIN = 5
export const MAX_BACKOFF_MIN = 6 * 60

/**
 * The first read for a new session: shortly after a hold's session starts (a lost payment must
 * confirm the booking, or an ended hold's session be expired at Stripe), or just after a pay-later
 * session closes (no slot is held; by then it is paid or expired).
 */
export function firstReconcileAt(opts: { purpose: 'hold' | 'later'; sessionExpiresAt: Date; now: Date }): Date {
  if (opts.purpose === 'later') return new Date(opts.sessionExpiresAt.getTime() + MIN)
  return new Date(opts.now.getTime() + SESSION_GRACE_MIN * MIN)
}

/**
 * The next read after `attempts` reads left the row pending. Never later than the end of a hold
 * that is still running, so an open session is expired at Stripe as soon as its hold ends.
 */
export function nextReconcileAt(opts: { attempts: number; holdExpiresAt: Date | null; now: Date }): Date {
  return backoffAt({ attempts: opts.attempts, now: opts.now, baseMin: BASE_BACKOFF_MIN, maxMin: MAX_BACKOFF_MIN, notAfter: opts.holdExpiresAt })
}
