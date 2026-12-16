import { describe, expect, it } from 'vitest'
import { cardSummary, disputeOpen, paymentBadge, type PaymentRowLite } from './summary'

const deposit = (over: Partial<PaymentRowLite> = {}): PaymentRowLite => ({
  id: 'dep', kind: 'deposit', method: 'card', status: 'succeeded', amount_cents: 2000, refunded_cents: 0,
  dispute_status: null, unapplied_reason: null, refund_of: null, livemode: false, ...over,
})
const refund = (amount: number, status: string, over: Partial<PaymentRowLite> = {}): PaymentRowLite => ({
  id: `re-${amount}-${status}`, kind: 'refund', method: 'card', status, amount_cents: amount, refunded_cents: 0,
  dispute_status: null, unapplied_reason: null, refund_of: 'dep', livemode: false, ...over,
})

describe('cardSummary', () => {
  it('is empty without an applied card deposit', () => {
    expect(cardSummary([], false)).toBeNull()
    expect(cardSummary([deposit({ status: 'pending' })], false)).toBeNull()
    expect(cardSummary([deposit({ status: 'canceled' })], false)).toBeNull()
    // Money that couldn't be applied (a late payment, a second payment) is not the booking's deposit
    expect(cardSummary([deposit({ unapplied_reason: 'hold_lost' })], false)).toBeNull()
    expect(cardSummary([deposit({ method: 'zelle' })], false)).toBeNull()
  })

  it('counts finished refunds as refunded and pending ones as set aside', () => {
    const s = cardSummary([deposit({ refunded_cents: 500 }), refund(500, 'succeeded'), refund(300, 'pending'), refund(200, 'failed')], false)
    expect(s).toEqual({ depositId: 'dep', paidCents: 2000, refundedCents: 500, pendingRefundCents: 300, refundableCents: 1200, disputeStatus: null })
  })

  it("counts only payments in this deployment's Stripe mode", () => {
    // A live payment seen from a test deployment (they share one database), and the reverse
    expect(cardSummary([deposit({ livemode: true })], false)).toBeNull()
    expect(cardSummary([deposit()], true)).toBeNull()
    expect(cardSummary([deposit({ livemode: true }), refund(500, 'succeeded', { livemode: true })], true)).toMatchObject({ refundedCents: 500 })
    // A refund from the other mode never counts against this mode's deposit
    expect(cardSummary([deposit(), refund(500, 'pending', { livemode: true })], false)).toMatchObject({ pendingRefundCents: 0, refundableCents: 2000 })
    // No Stripe configured: no card money is shown
    expect(cardSummary([deposit()], null)).toBeNull()
  })

  it('ignores refunds of another deposit and never goes below zero', () => {
    const s = cardSummary([deposit({ status: 'refunded', refunded_cents: 2000 }), refund(2000, 'succeeded'), refund(900, 'pending', { refund_of: 'other' })], false)
    expect(s).toMatchObject({ refundedCents: 2000, pendingRefundCents: 0, refundableCents: 0 })
  })
})

describe('paymentBadge', () => {
  const card = (rows: PaymentRowLite[]) => cardSummary(rows, false)
  it('has no badge without a card payment', () => {
    expect(paymentBadge(null)).toBeNull()
  })

  it('picks the most urgent state', () => {
    expect(paymentBadge(card([deposit()]))?.key).toBe('paid_card')
    expect(paymentBadge(card([deposit(), refund(300, 'pending')]))?.key).toBe('partly_refunded')
    expect(paymentBadge(card([deposit({ refunded_cents: 2000, status: 'refunded' }), refund(2000, 'succeeded')]))?.key).toBe('refunded')
    expect(paymentBadge(card([deposit({ dispute_status: 'needs_response', refunded_cents: 2000 })]))).toEqual({ key: 'disputed', tone: 'danger' })
    expect(paymentBadge(card([deposit({ dispute_status: 'lost' })]))?.key).toBe('dispute_lost')
    expect(paymentBadge(card([deposit({ dispute_status: 'won' })]))?.key).toBe('paid_card')
  })

  it('knows which disputes are still open', () => {
    expect(disputeOpen('needs_response')).toBe(true)
    expect(disputeOpen('under_review')).toBe(true)
    expect(disputeOpen('won')).toBe(false)
    expect(disputeOpen(null)).toBe(false)
  })
})
