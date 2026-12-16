/**
 * Refund rules for card deposits, as pure functions over integer cents. The database
 * (reserve_refund) enforces the same ceiling under a row lock; these decide what to offer and
 * check input before anything reaches Stripe.
 */
import type { DepositRefundRule } from '@/lib/booking/settings'
import { withinCustomerWindow, type PaymentSnapshot } from '@/lib/booking/status'

/** Money still refundable on a payment. */
export function refundableCents(payment: { amountCents: number; refundedCents: number }): number {
  return Math.max(0, payment.amountCents - Math.max(0, payment.refundedCents))
}

export interface CancelRefundInput {
  /** owner: the business cancels or declines; customer: the customer cancels */
  actor: 'owner' | 'customer'
  startsAt: string | null
  windowHours: number
  rule: DepositRefundRule
  paidCents: number
  refundedCents: number
  now?: Date
}

/**
 * What to refund when a paid booking is canceled. The business canceling or declining suggests the
 * whole remaining deposit (the owner can change it). A customer canceling before the window gets
 * what the business's rule allows; after the window, nothing.
 */
export function refundOnCancel(input: CancelRefundInput): number {
  const remaining = refundableCents({ amountCents: input.paidCents, refundedCents: input.refundedCents })
  if (remaining === 0) return 0
  if (input.actor === 'owner') return remaining
  if (!withinCustomerWindow(input.startsAt, input.windowHours, input.now)) return 0
  return Math.min(remaining, ruleAmount(input.rule, input.paidCents))
}

/** The rule's refund on a deposit of `paidCents`, before what was already refunded. */
export function ruleAmount(rule: DepositRefundRule, paidCents: number): number {
  if (!rule.allowed || paidCents <= 0) return 0
  switch (rule.amount) {
    case 'full':
      return paidCents
    case 'percent':
      return Math.min(paidCents, Math.round((paidCents * Math.min(Math.max(rule.value, 0), 100)) / 100))
    case 'fixed':
      return Math.min(paidCents, Math.max(0, Math.round(rule.value)))
  }
}

/**
 * What asking Stripe for a refund came to (issueRefund): taken (succeeded, or pending on its way),
 * failed, or more than is left (another refund set the money aside first).
 */
export type RefundResult = 'succeeded' | 'pending' | 'failed' | 'too_large'

/** What the person who asked hears: the refund was sent, or why not (an action error code) */
export type RefundOutcome = 'sent' | 'refund_failed' | 'refund_too_large'

const OUTCOMES = {
  succeeded: 'sent',
  pending: 'sent',
  failed: 'refund_failed',
  too_large: 'refund_too_large',
} as const satisfies Record<RefundResult, RefundOutcome>

/** The one reading of a refund's result, for every caller (a new result must be decided here). */
export function refundOutcome(result: RefundResult): RefundOutcome {
  return OUTCOMES[result]
}

export type RefundCheck = { ok: true } | { ok: false; code: 'refund_invalid' | 'refund_too_large' }

/** A refund the owner asks for: whole positive cents, no more than what is left. */
export function checkRefund(requestedCents: number, remainingCents: number): RefundCheck {
  if (!Number.isInteger(requestedCents) || requestedCents <= 0) return { ok: false, code: 'refund_invalid' }
  if (requestedCents > remainingCents) return { ok: false, code: 'refund_too_large' }
  return { ok: true }
}

/** The booking's payment snapshot once `refundedCents` of its card deposit have been returned. */
export function snapshotAfterRefund(snapshot: PaymentSnapshot, refundedCents: number): PaymentSnapshot {
  const refunded = Math.max(0, Math.min(refundedCents, snapshot.paidCents))
  return {
    ...snapshot,
    refundedCents: refunded,
    depositStatus: snapshot.paidCents > 0 && refunded >= snapshot.paidCents ? 'refunded' : snapshot.depositStatus,
  }
}

/** Stripe's refund status in our terms (requires_action is still on its way). */
export function refundRowStatus(status: string | null | undefined): 'pending' | 'succeeded' | 'failed' | 'canceled' {
  if (status === 'succeeded' || status === 'failed' || status === 'canceled') return status
  return 'pending'
}

export interface RefundPolicyCopy {
  none: string
  full: string
  percent: string
  fixed: string
  fullAnytime: string
  percentAnytime: string
  fixedAnytime: string
  later: string
  hour: string
  hours: string
  /** A request can be withdrawn with the whole deposit back until the business confirms */
  request: string
}

/**
 * The refund terms the customer reads before paying a card deposit, from the business's rule and
 * cancellation window: what a customer who cancels in time gets back, and that later
 * cancellations get nothing. `amount` formats cents (the caller's locale).
 */
export function refundPolicyText(
  rule: DepositRefundRule,
  windowHours: number,
  copy: RefundPolicyCopy,
  amount: (cents: number) => string,
  /** A booking the business confirms itself, which can be withdrawn any time with a full refund (requestWithdraw) */
  opts: { request?: boolean } = {},
): string {
  const confirmed = confirmedTerms(rule, windowHours, copy, amount)
  return opts.request ? `${copy.request} ${confirmed}` : confirmed
}

function confirmedTerms(rule: DepositRefundRule, windowHours: number, copy: RefundPolicyCopy, amount: (cents: number) => string): string {
  if (!rule.allowed || (rule.amount !== 'full' && rule.value <= 0)) return copy.none
  const anytime = windowHours <= 0
  const hours = (windowHours === 1 ? copy.hour : copy.hours).replace('{n}', String(windowHours))
  const template = anytime ? copy[ANYTIME[rule.amount]] : copy[rule.amount]
  const text = template
    .replace('{hours}', hours)
    .replace('{percent}', String(Math.min(Math.max(Math.round(rule.value), 1), 100)))
    .replace('{amount}', amount(Math.round(rule.value)))
  return anytime ? text : `${text} ${copy.later}`
}

const ANYTIME = { full: 'fullAnytime', percent: 'percentAnytime', fixed: 'fixedAnytime' } as const
