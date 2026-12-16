import { describe, expect, it } from 'vitest'
import { historyLabel } from './history'

const deposit = { kind: 'deposit' as const, status: 'succeeded', amountCents: 2000, refundedCents: 0, disputeStatus: null, unappliedReason: null }

describe('historyLabel', () => {
  it('labels deposits by what happened to them', () => {
    expect(historyLabel(deposit)).toEqual({ key: 'paid', tone: 'success' })
    expect(historyLabel({ ...deposit, refundedCents: 500 }).key).toBe('partly_refunded')
    expect(historyLabel({ ...deposit, status: 'refunded', refundedCents: 2000 }).key).toBe('refunded')
    expect(historyLabel({ ...deposit, status: 'refunded', refundedCents: 2000, unappliedReason: 'hold_lost' }).key).toBe('returned')
    // Not applied, and not all of it back yet (a refund still on its way, or retried by the tick)
    expect(historyLabel({ ...deposit, refundedCents: 500, unappliedReason: 'hold_lost' })).toEqual({ key: 'refund_pending', tone: 'info' })
  })

  it('puts disputes first', () => {
    expect(historyLabel({ ...deposit, refundedCents: 2000, disputeStatus: 'needs_response' })).toEqual({ key: 'disputed', tone: 'danger' })
    expect(historyLabel({ ...deposit, disputeStatus: 'won' }).key).toBe('dispute_won')
    expect(historyLabel({ ...deposit, disputeStatus: 'lost' }).key).toBe('dispute_lost')
  })

  it('labels refunds by their status', () => {
    const refund = { ...deposit, kind: 'refund' as const, amountCents: 500 }
    expect(historyLabel(refund).key).toBe('refund')
    expect(historyLabel({ ...refund, status: 'pending' }).key).toBe('refund_pending')
    expect(historyLabel({ ...refund, status: 'failed' })).toEqual({ key: 'refund_failed', tone: 'danger' })
    expect(historyLabel({ ...refund, status: 'canceled' }).key).toBe('refund_failed')
  })
})
