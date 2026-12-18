import { billsOrOwes, isLiveStatus, lapseReasonOf, statusEffect, type LapseReason, type StatusEffect } from './statuses'

/**
 * Which subscription is the business's current one when Stripe holds several (a second checkout,
 * a replaced card, an old canceled one). Pure, and the same ranking as `public.current_subscription`
 * in SQL (migration 20261217100000_billing.sql), which the database tests check against this
 * table of cases: a live subscription first, then one with a payment overdue, then one not yet
 * paid, then one that ended. Among those that bill (live, overdue) the OLDEST wins, so a second
 * payment never replaces the subscription on file (v1's rule: the operator is told, and the
 * second takes over only when the first ends); among the others the newest does. Ties go to the
 * larger id, so the answer never wobbles.
 */
export interface SubscriptionLike {
  id: string
  status: string
  /** ISO timestamp of the subscription's creation at Stripe */
  createdAt: string
}

const RANK: Record<StatusEffect, number> = { live: 0, lapsing: 1, none: 2, ended: 3 }

export function rankSubscriptions<T extends SubscriptionLike>(rows: readonly T[]): T[] {
  return [...rows].sort((a, b) => {
    const byStatus = RANK[statusEffect(a.status)] - RANK[statusEffect(b.status)]
    if (byStatus) return byStatus
    // Established billing subscriptions keep their place; for the rest the latest is the one that matters
    const billing = RANK[statusEffect(a.status)] <= RANK.lapsing
    const byTime = billing ? Date.parse(a.createdAt) - Date.parse(b.createdAt) : Date.parse(b.createdAt) - Date.parse(a.createdAt)
    if (byTime) return byTime
    return a.id < b.id ? 1 : a.id > b.id ? -1 : 0
  })
}

export function currentSubscription<T extends SubscriptionLike>(rows: readonly T[]): T | null {
  return rankSubscriptions(rows)[0] ?? null
}

/**
 * Subscriptions that bill (or owe a payment) besides the current one: the operator is told, and
 * nothing is applied over the current one. An unfinished checkout is not one.
 */
export function extraBillingSubscriptions<T extends SubscriptionLike>(rows: readonly T[]): T[] {
  const current = currentSubscription(rows)
  return rows.filter((r) => r.id !== current?.id && billsOrOwes(r.status))
}

/**
 * What a running lockout countdown (`lapseAt`) is about: the subscription that started it and
 * why, for the owner's warning, the operator's email, the banner and Settings → Plan. Null while
 * no countdown runs.
 *
 * The database starts the clock only from the current subscription when it lapses or ends
 * (`private.apply_billing`) and clears it when one is live, so the cause is the best-ranked
 * subscription that runs a clock: the current one, or, when the current one is an unfinished
 * checkout, the ended one behind it. A clock with no such subscription left on file (none in this
 * billing mode) is told as ended: there is nothing the business is on.
 */
export function lapseCause<T extends SubscriptionLike>(lapseAt: string | null, rows: readonly T[]): { reason: LapseReason; subscription: T | null } | null {
  if (!lapseAt) return null
  const cause = currentSubscription(rows.filter((r) => lapseReasonOf(r.status) !== null))
  return { reason: (cause && lapseReasonOf(cause.status)) ?? 'ended', subscription: cause }
}

/** Why a lock was lifted: a subscription paid again, or the business owes nothing anymore */
export type UnlockReason = 'paid' | 'waived'
export const UNLOCK_REASONS = ['paid', 'waived'] as const satisfies readonly UnlockReason[]

/**
 * Why the lock is gone, as the owner is told: `paid` while the current subscription is live (the
 * payment went through), else `waived`: the operator comped it or put it back to demo, or the
 * billing mode it owed in was switched away. Only `paid` may thank anyone for a payment.
 */
export function unlockCause<T extends SubscriptionLike>(rows: readonly T[]): UnlockReason {
  const current = currentSubscription(rows)
  return current && isLiveStatus(current.status) ? 'paid' : 'waived'
}
