/**
 * A booking's card deposit as the dashboard shows it, from its payments rows (pure, tested). A
 * booking has at most one card deposit applied to it: a second payment for the same booking is
 * stored as unapplied and refunded (record_card_payment), so it never counts here.
 *
 * Preview (test keys) and production (live keys) share one database, so a booking can carry
 * payments from both Stripe modes. Only rows in this deployment's mode count: the other mode's
 * money can't be refunded or acted on from here. Every reader of a booking's card money goes
 * through cardSummary with the deployment's mode (stripeMode()).
 */

/** The payments columns this reads (a structural subset of the row) */
export interface PaymentRowLite {
  id: string
  kind: string
  method: string
  status: string
  amount_cents: number
  refunded_cents: number
  dispute_status: string | null
  unapplied_reason: string | null
  refund_of: string | null
  livemode: boolean
}

export interface CardSummary {
  depositId: string
  paidCents: number
  /** Refunds Stripe has completed */
  refundedCents: number
  /** Refunds asked for and not finished yet: already set aside, so not refundable again */
  pendingRefundCents: number
  refundableCents: number
  disputeStatus: string | null
}

/** `livemode`: this deployment's Stripe mode; null (no Stripe configured) shows no card money. */
export function cardSummary(allRows: readonly PaymentRowLite[], livemode: boolean | null): CardSummary | null {
  if (livemode === null) return null
  const rows = allRows.filter((r) => r.livemode === livemode)
  const deposit = rows.find((r) => r.kind === 'deposit' && r.method === 'card' && (r.status === 'succeeded' || r.status === 'refunded') && !r.unapplied_reason)
  if (!deposit) return null
  const refunds = rows.filter((r) => r.kind === 'refund' && r.refund_of === deposit.id)
  const sum = (status: string) => refunds.filter((r) => r.status === status).reduce((total, r) => total + r.amount_cents, 0)
  const refunded = Math.min(deposit.amount_cents, Math.max(deposit.refunded_cents, sum('succeeded')))
  const pending = sum('pending')
  return {
    depositId: deposit.id,
    paidCents: deposit.amount_cents,
    refundedCents: refunded,
    pendingRefundCents: pending,
    refundableCents: Math.max(0, deposit.amount_cents - refunded - pending),
    disputeStatus: deposit.dispute_status,
  }
}

/**
 * Stripe's dispute statuses while the business can still respond or is waiting on the outcome.
 * Mirrors private.dispute_open, which picks the dispute a deposit's dispute_status shows.
 */
const OPEN_DISPUTES = new Set(['warning_needs_response', 'needs_response', 'warning_under_review', 'under_review', 'appeal_needs_response', 'appeal_under_review'])

export type PaymentBadgeKey = 'paid_card' | 'partly_refunded' | 'refunded' | 'disputed' | 'dispute_lost'
export type PaymentBadge = { key: PaymentBadgeKey; tone: 'success' | 'neutral' | 'danger' | 'info' }

/**
 * The card payment badge a booking or order shows in lists and details, most urgent first. A
 * booking still waiting for its card payment has none: its status already says so.
 */
export function paymentBadge(card: CardSummary | null): PaymentBadge | null {
  if (!card) return null
  if (card.disputeStatus && OPEN_DISPUTES.has(card.disputeStatus)) return { key: 'disputed', tone: 'danger' }
  if (card.disputeStatus === 'lost') return { key: 'dispute_lost', tone: 'danger' }
  if (card.refundedCents >= card.paidCents) return { key: 'refunded', tone: 'neutral' }
  if (card.refundedCents > 0 || card.pendingRefundCents > 0) return { key: 'partly_refunded', tone: 'info' }
  return { key: 'paid_card', tone: 'success' }
}

/** A dispute Stripe still has open (the business may need to respond in its Stripe dashboard). */
export function disputeOpen(status: string | null | undefined): boolean {
  return Boolean(status && OPEN_DISPUTES.has(status))
}
