/**
 * What a Stripe subscription's status means for the business (v1's rules, kept). Read from the
 * subscription as Stripe reports it now, never from an event's copy.
 *
 * One table says what each status does (`STATUS_EFFECTS`), and everything else is derived from it:
 * which subscription is current (current.ts), which ones bill (`billsOrOwes`), when the lockout
 * clock starts (lapse.ts, and `private.subscription_rank` in SQL, which the database tests check
 * against it), and why a running clock runs (`lapseReasonOf`). A new status is one entry here, and
 * if it lapses, `LAPSE_REASONS` will not compile until it says what the owner is told.
 *
 * - `live`: subscribed and unlocked;
 * - `lapsing`: the business owes something (starts the lockout clock, only for a business that was live);
 * - `ended`: canceled (the same clock, from the day it ended);
 * - `none`: a checkout not finished: says nothing about the business, and an unknown status never locks anyone.
 */
export type StatusEffect = 'live' | 'lapsing' | 'ended' | 'none'

const STATUS_EFFECTS = {
  active: 'live',
  trialing: 'live',
  past_due: 'lapsing',
  unpaid: 'lapsing',
  // Stripe pauses a subscription whose trial ended without a payment method: nothing was charged,
  // but the business owes a card
  paused: 'lapsing',
  incomplete: 'none',
  incomplete_expired: 'none',
  canceled: 'ended',
} as const satisfies Record<string, StatusEffect>

export type SubscriptionStatus = keyof typeof STATUS_EFFECTS
export const SUBSCRIPTION_STATUSES = Object.keys(STATUS_EFFECTS) as SubscriptionStatus[]

/** The statuses that start the lockout clock while the subscription is still open */
export type LapsingStatus = { [S in SubscriptionStatus]: (typeof STATUS_EFFECTS)[S] extends 'lapsing' ? S : never }[SubscriptionStatus]

export function isSubscriptionStatus(status: string | null | undefined): status is SubscriptionStatus {
  return typeof status === 'string' && Object.hasOwn(STATUS_EFFECTS, status)
}

export function statusEffect(status: string | null | undefined): StatusEffect {
  return isSubscriptionStatus(status) ? STATUS_EFFECTS[status] : 'none'
}

/** Paid up and in good standing */
export function isLiveStatus(status: string | null | undefined): boolean {
  return statusEffect(status) === 'live'
}

/** Not ended: live, or struggling but still able to bill (an unknown status counts as open) */
export function isOpenStatus(status: string | null | undefined): boolean {
  return Boolean(status) && status !== 'canceled' && status !== 'incomplete_expired'
}

/**
 * A subscription the business is on: live, or owing something. What the operator hears about once,
 * and what makes a second subscription a duplicate. An unfinished checkout and an ended one are not.
 */
export function billsOrOwes(status: string | null | undefined): boolean {
  const effect = statusEffect(status)
  return effect === 'live' || effect === 'lapsing'
}

/**
 * Why a lockout countdown runs, which decides what the owner is asked to do: update a card that
 * failed, add a card after a trial, or subscribe again. The emails, the dashboard banner and
 * Settings → Plan all word the countdown by it.
 */
export type LapseReason = 'payment_failed' | 'trial_ended' | 'ended'
export const LAPSE_REASON_LIST: readonly LapseReason[] = ['payment_failed', 'trial_ended', 'ended']

const LAPSE_REASONS: Record<LapsingStatus, LapseReason> = {
  past_due: 'payment_failed',
  unpaid: 'payment_failed',
  paused: 'trial_ended',
}

/** The reason a subscription in this status runs the countdown, or null if it runs none */
export function lapseReasonOf(status: string | null | undefined): LapseReason | null {
  if (!isSubscriptionStatus(status)) return null
  const effect = STATUS_EFFECTS[status]
  if (effect === 'ended') return 'ended'
  if (effect === 'lapsing') return LAPSE_REASONS[status as LapsingStatus]
  return null
}

/**
 * The one date Settings → Plan shows for a subscription, decided by what its status means: a live
 * one renews (or, on a trial, the trial ends) unless it is set to end; one that owes something
 * renews nothing (the countdown says when the business locks); an ended one ended; an unfinished
 * checkout has no date.
 */
export type SubscriptionDate = { kind: 'renews' | 'trial_ends' | 'ends' | 'ended'; at: string } | null

export function subscriptionDate(sub: { status: string; currentPeriodEnd: string | null; cancelAt: string | null; endedAt: string | null }): SubscriptionDate {
  const effect = statusEffect(sub.status)
  switch (effect) {
    case 'live':
      if (sub.cancelAt) return { kind: 'ends', at: sub.cancelAt }
      return sub.currentPeriodEnd ? { kind: sub.status === 'trialing' ? 'trial_ends' : 'renews', at: sub.currentPeriodEnd } : null
    case 'lapsing':
      return sub.cancelAt ? { kind: 'ends', at: sub.cancelAt } : null
    case 'ended': {
      const end = sub.endedAt ?? sub.cancelAt
      return end ? { kind: 'ended', at: end } : null
    }
    case 'none':
      return null
  }
}
