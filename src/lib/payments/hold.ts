/**
 * How long a slot is held while the customer pays by card, and when the Checkout session closes.
 * Stripe-hosted Checkout stays open at least 30 minutes after it is created, so a card hold lasts
 * at least that long whatever the business's `holdMinutes`. The hold outlives the session by a
 * few minutes, so a payment made in the session's last second still finds its slot held.
 */

/** Stripe's minimum Checkout session lifetime */
export const CHECKOUT_MIN_MINUTES = 30
/** The hold outlives the session by this much */
export const HOLD_GRACE_MINUTES = 3
/** Slack for the time between checking the hold and Stripe creating the session */
const CREATE_SLACK_MS = 15_000
/**
 * The longest a request runs (the function limit: 300 s on Vercel). The hold is placed at the start
 * of the booking or order submit and its session created at the end of it, so the session closes
 * this long after the promised minutes: a session started by the same request always fits, however
 * slow the request was, and the submit never ends the hold it just placed.
 */
export const REQUEST_MAX_MINUTES = 5
/** A pay-later session (no slot held) stays open this long */
export const PAY_LATER_MINUTES = 60

const MIN = 60_000

/** The hold for a booking placed now: what the customer is told, and when the hold ends. */
export function cardHold(holdMinutes: number, now: Date): { minutes: number; holdExpiresAt: Date } {
  const minutes = Math.max(Math.round(holdMinutes), CHECKOUT_MIN_MINUTES)
  return { minutes, holdExpiresAt: new Date(now.getTime() + (minutes + REQUEST_MAX_MINUTES + HOLD_GRACE_MINUTES) * MIN) }
}

/**
 * When a Checkout session created now for this hold should close (epoch seconds): the grace before
 * the hold ends, but never sooner than Stripe allows. Null when the hold has too little time left
 * for a new session; the customer then resumes the open one or starts over.
 */
export function checkoutExpiresAt(holdExpiresAt: Date, now: Date): number | null {
  const target = holdExpiresAt.getTime() - HOLD_GRACE_MINUTES * MIN
  const earliest = now.getTime() + CHECKOUT_MIN_MINUTES * MIN + CREATE_SLACK_MS
  if (target < earliest) return null
  return Math.floor(target / 1000)
}

/** When a pay-later session (deposit owed on a booking that holds nothing) closes. */
export function payLaterExpiresAt(now: Date): number {
  return Math.floor((now.getTime() + PAY_LATER_MINUTES * MIN + CREATE_SLACK_MS) / 1000)
}

/** Seconds left to pay on a hold (0 once its session has closed), for the countdown. */
export function holdSecondsLeft(holdExpiresAt: string | Date | null, now: Date): number {
  if (!holdExpiresAt) return 0
  return Math.max(0, Math.floor((new Date(holdExpiresAt).getTime() - HOLD_GRACE_MINUTES * MIN - now.getTime()) / 1000))
}
