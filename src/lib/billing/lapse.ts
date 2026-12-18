import { statusEffect } from './statuses'

/**
 * The lockout rule (v1's, with its days now a setting): a payment goes overdue, the owner gets a
 * warning for `lockoutDays`, then the business is locked until it pays. The clock starts at the
 * first lapse and is kept until the business is live again. Pure; the database keeps the dates
 * (businesses.billing_lapse_at, locked_at) and the tick applies the lock (sync_billing_locks).
 */
export const DAY_MS = 86_400_000

export type LapseState =
  | { kind: 'ok' }
  | { kind: 'warning'; lockAt: Date; daysLeft: number }
  | { kind: 'locked'; since: Date }

/** When a lapse that began at `lapseAt` locks the business. */
export function lockAt(lapseAt: Date, lockoutDays: number): Date {
  return new Date(lapseAt.getTime() + lockoutDays * DAY_MS)
}

export function lapseState(input: { lapseAt: Date | null; lockoutDays: number; now: Date }): LapseState {
  if (!input.lapseAt) return { kind: 'ok' }
  const at = lockAt(input.lapseAt, input.lockoutDays)
  if (at.getTime() <= input.now.getTime()) return { kind: 'locked', since: at }
  return { kind: 'warning', lockAt: at, daysLeft: Math.ceil((at.getTime() - input.now.getTime()) / DAY_MS) }
}

/**
 * When a not-live subscription's clock starts: the day a canceled one ended (so an operator's
 * cancel at period end warns for the usual days after the end, never before), otherwise now (the
 * sync noticed the overdue payment). The database keeps the earliest and clears it when live.
 */
export function lapseSince(sub: { status: string; endedAt: Date | null }, now: Date): Date | null {
  const effect = statusEffect(sub.status)
  if (effect === 'lapsing') return now
  if (effect === 'ended') return sub.endedAt ?? now
  return null
}

/** The platform default, a business's own days overriding it (null: use the default). */
export function effectiveLockoutDays(business: { lockoutDays: number | null }, platformDays: number): number {
  return business.lockoutDays ?? platformDays
}

export const LOCKOUT_DAYS_MAX = 365
export function validLockoutDays(days: unknown): days is number {
  return typeof days === 'number' && Number.isInteger(days) && days >= 0 && days <= LOCKOUT_DAYS_MAX
}
