import { lapseState, type LapseState } from './lapse'
import type { BillingState } from './state'

/**
 * What a business's billing means for the product, from the columns the database keeps
 * (businesses.billing_state, billing_lapse_at, locked_at). The lock itself is a stored fact
 * (`lockedAt`), set and cleared by the database (sync_billing_locks, record_subscription), so
 * every reader (a page, the tick, a feed) agrees without recomputing time; the warning is shown
 * from the lapse date.
 */
export interface BillingFacts {
  state: BillingState
  /** ISO timestamps: a business is cached as JSON, which has no Date */
  lapseAt: string | null
  lockedAt: string | null
}

export function isLocked(b: Pick<BillingFacts, 'lockedAt'>): boolean {
  return b.lockedAt !== null
}

/** The owner's banner: nothing, a countdown, or the lock. Only a subscribed business has a lapse. */
export function billingBanner(b: BillingFacts, lockoutDays: number, now: Date): LapseState {
  if (b.state !== 'subscribed') return { kind: 'ok' }
  if (b.lockedAt) return { kind: 'locked', since: new Date(b.lockedAt) }
  return lapseState({ lapseAt: b.lapseAt ? new Date(b.lapseAt) : null, lockoutDays, now })
}

/**
 * Whether a customer can reach the business's public site. A suspended business is never
 * visible; a locked one is, unless `lockTakesSiteDown` (the business's own setting, else the
 * platform default) is on, in which case it answers like a suspended one.
 */
export function siteVisible(b: { status: string; lockedAt: string | null; lockTakesSiteDown: boolean | null }, platformTakesDown: boolean): boolean {
  if (b.status === 'suspended') return false
  return !(isLocked(b) && (b.lockTakesSiteDown ?? platformTakesDown))
}

/**
 * The one lock rule, for members and customers alike: a locked business stops *selling* (new
 * bookings, orders, card money, dashboard writes) but keeps *honouring* what it already took and
 * paying what it owes. A gate says which side it is on by being marked `whileLocked`; everything
 * unmarked is refused while locked. `lockRefuses` (members) and the customer capabilities
 * (src/lib/booking/customer-access.ts) both ask this, so the two halves can't drift apart.
 */
export function lockAllows(spec: { whileLocked?: boolean }, locked: boolean): boolean {
  return !locked || spec.whileLocked === true
}

/**
 * A locked business's dashboard is read-only: every write is refused (`locked`) except what pays
 * the subscription (the Plan feature) and what returns money to customers (a gate marked
 * `whileLocked`: refunds). A platform operator in support mode is never locked out: they are
 * there to help. `requireBusinessAccess` (src/lib/auth/access.ts) asks this for every action, and
 * the test mock of it asks the same function, so the two can't differ.
 */
export type LockGate = string | { feature?: string; permission?: string; whileLocked?: true }

export function lockRefuses(gate: LockGate, who: { locked: boolean; via: 'member' | 'operator' }): boolean {
  if (who.via !== 'member') return false
  const whileLocked = typeof gate !== 'string' && (gate.feature === 'plan' || gate.whileLocked === true)
  return !lockAllows({ whileLocked }, who.locked)
}
