import { describe, expect, it } from 'vitest'
import type { DepositRefundRule } from '@/lib/booking/settings'
import type { PaymentSnapshot } from '@/lib/booking/status'
import { checkRefund, refundableCents, refundOnCancel, refundOutcome, refundPolicyText, ruleAmount, snapshotAfterRefund } from './refunds'

describe('refundPolicyText', () => {
  const copy = {
    none: 'none.',
    full: 'full {hours}.',
    percent: '{percent}% {hours}.',
    fixed: '{amount} {hours}.',
    fullAnytime: 'full anytime.',
    percentAnytime: '{percent}% anytime.',
    fixedAnytime: '{amount} anytime.',
    later: 'later none.',
    hour: '{n} hour',
    hours: '{n} hours',
    request: 'request.',
  }
  const money = (c: number) => `$${(c / 100).toFixed(2)}`

  it('states each rule with the window', () => {
    expect(refundPolicyText({ allowed: true, amount: 'full', value: 0 }, 24, copy, money)).toBe('full 24 hours. later none.')
    expect(refundPolicyText({ allowed: true, amount: 'percent', value: 50 }, 1, copy, money)).toBe('50% 1 hour. later none.')
    expect(refundPolicyText({ allowed: true, amount: 'fixed', value: 1000 }, 48, copy, money)).toBe('$10.00 48 hours. later none.')
  })

  it('drops the window when there is none, and says so when nothing is refunded', () => {
    expect(refundPolicyText({ allowed: true, amount: 'full', value: 0 }, 0, copy, money)).toBe('full anytime.')
    expect(refundPolicyText({ allowed: false, amount: 'full', value: 0 }, 24, copy, money)).toBe('none.')
    expect(refundPolicyText({ allowed: true, amount: 'fixed', value: 0 }, 24, copy, money)).toBe('none.')
  })

  it('says first that a request can be withdrawn for the whole deposit, then the rule once confirmed', () => {
    expect(refundPolicyText({ allowed: true, amount: 'full', value: 0 }, 24, copy, money, { request: true })).toBe('request. full 24 hours. later none.')
    expect(refundPolicyText({ allowed: false, amount: 'full', value: 0 }, 24, copy, money, { request: true })).toBe('request. none.')
  })
})

const now = new Date('2027-01-10T18:00:00Z')
const hoursAhead = (h: number) => new Date(now.getTime() + h * 3_600_000).toISOString()
const FULL: DepositRefundRule = { allowed: true, amount: 'full', value: 0 }
const base = { startsAt: hoursAhead(48), windowHours: 24, rule: FULL, paidCents: 5000, refundedCents: 0, now }

describe('refundOnCancel', () => {
  it('suggests the whole remaining deposit when the business cancels, even late', () => {
    expect(refundOnCancel({ ...base, actor: 'owner', startsAt: hoursAhead(1) })).toBe(5000)
    expect(refundOnCancel({ ...base, actor: 'owner', refundedCents: 1500 })).toBe(3500)
  })

  it('follows the rule for a customer canceling before the window', () => {
    expect(refundOnCancel({ ...base, actor: 'customer' })).toBe(5000)
    expect(refundOnCancel({ ...base, actor: 'customer', rule: { allowed: true, amount: 'percent', value: 50 } })).toBe(2500)
    expect(refundOnCancel({ ...base, actor: 'customer', rule: { allowed: true, amount: 'fixed', value: 2000 } })).toBe(2000)
    expect(refundOnCancel({ ...base, actor: 'customer', rule: { allowed: false, amount: 'full', value: 0 } })).toBe(0)
  })

  it('refunds nothing to a customer after the window starts', () => {
    expect(refundOnCancel({ ...base, actor: 'customer', startsAt: hoursAhead(23.9) })).toBe(0)
    // Exactly at the window edge still counts as inside
    expect(refundOnCancel({ ...base, actor: 'customer', startsAt: hoursAhead(24) })).toBe(5000)
  })

  it('never offers more than what is left', () => {
    expect(refundOnCancel({ ...base, actor: 'customer', refundedCents: 4500 })).toBe(500)
    expect(refundOnCancel({ ...base, actor: 'customer', rule: { allowed: true, amount: 'fixed', value: 9000 } })).toBe(5000)
    expect(refundOnCancel({ ...base, actor: 'owner', refundedCents: 5000 })).toBe(0)
  })

  it('treats a booking without a start (an order without a time) as inside the window', () => {
    expect(refundOnCancel({ ...base, actor: 'customer', startsAt: null })).toBe(5000)
  })
})

describe('ruleAmount', () => {
  it('rounds percentages to the cent and clamps odd values', () => {
    expect(ruleAmount({ allowed: true, amount: 'percent', value: 33 }, 1999)).toBe(660)
    expect(ruleAmount({ allowed: true, amount: 'percent', value: 150 }, 1000)).toBe(1000)
    expect(ruleAmount(FULL, 0)).toBe(0)
  })
})

describe('checkRefund', () => {
  it('accepts whole cents up to what is left', () => {
    expect(checkRefund(2500, 5000)).toEqual({ ok: true })
    expect(checkRefund(5000, 5000)).toEqual({ ok: true })
  })

  it('refuses more than what is left, zero, negatives and fractions', () => {
    expect(checkRefund(5001, 5000)).toEqual({ ok: false, code: 'refund_too_large' })
    expect(checkRefund(0, 5000)).toEqual({ ok: false, code: 'refund_invalid' })
    expect(checkRefund(-100, 5000)).toEqual({ ok: false, code: 'refund_invalid' })
    expect(checkRefund(10.5, 5000)).toEqual({ ok: false, code: 'refund_invalid' })
  })
})

describe('refundableCents', () => {
  it('is the amount minus refunds, never negative', () => {
    expect(refundableCents({ amountCents: 5000, refundedCents: 1200 })).toBe(3800)
    expect(refundableCents({ amountCents: 5000, refundedCents: 6000 })).toBe(0)
  })
})

describe('snapshotAfterRefund', () => {
  const paid: PaymentSnapshot = { method: 'card', depositCents: 5000, depositStatus: 'paid', paidCents: 5000 }

  it('keeps a partly refunded deposit paid and records the refund', () => {
    expect(snapshotAfterRefund(paid, 2000)).toEqual({ ...paid, refundedCents: 2000 })
  })

  it('marks a fully refunded deposit refunded', () => {
    expect(snapshotAfterRefund(paid, 5000)).toEqual({ ...paid, refundedCents: 5000, depositStatus: 'refunded' })
  })
})

describe('refundOutcome', () => {
  it('calls a refund sent only when Stripe took it', () => {
    expect(refundOutcome('succeeded')).toBe('sent')
    expect(refundOutcome('pending')).toBe('sent')
    expect(refundOutcome('failed')).toBe('refund_failed')
    // Another refund set the money aside first: nothing was sent for this one
    expect(refundOutcome('too_large')).toBe('refund_too_large')
  })
})
