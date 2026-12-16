import { describe, expect, it } from 'vitest'
import { ACCOUNT_EVENT_TYPES, accountEventResource, accountStatus, paymentEventResource, PAYMENT_EVENT_TYPES, sessionState, type V2AccountLike } from './events'

describe('paymentEventResource', () => {
  it('names the session for every checkout event, whatever the event says about payment', () => {
    for (const type of ['checkout.session.completed', 'checkout.session.async_payment_succeeded', 'checkout.session.async_payment_failed', 'checkout.session.expired']) {
      expect(paymentEventResource(type, { id: 'cs_1', object: 'checkout.session' })).toEqual({ kind: 'checkout_session', id: 'cs_1' })
    }
  })

  it('names the charge, refund or dispute behind refund and dispute events', () => {
    expect(paymentEventResource('charge.refunded', { id: 'ch_1', object: 'charge' })).toEqual({ kind: 'charge', id: 'ch_1' })
    expect(paymentEventResource('charge.refund.updated', { id: 're_1', object: 'refund' })).toEqual({ kind: 'refund', id: 're_1' })
    for (const type of ['charge.dispute.created', 'charge.dispute.updated', 'charge.dispute.closed', 'charge.dispute.funds_withdrawn', 'charge.dispute.funds_reinstated']) {
      expect(paymentEventResource(type, { id: 'du_1', object: 'dispute' })).toEqual({ kind: 'dispute', id: 'du_1' })
    }
  })

  it('ignores anything else, including platform billing events, and objects without an id', () => {
    expect(paymentEventResource('invoice.payment_succeeded', { id: 'in_1' })).toBeNull()
    expect(paymentEventResource('payment_intent.succeeded', { id: 'pi_1' })).toBeNull()
    expect(paymentEventResource('charge.refunded', {})).toBeNull()
    expect(paymentEventResource('charge.refunded', null)).toBeNull()
  })

  it('handles every event the endpoint subscribes to', () => {
    for (const type of PAYMENT_EVENT_TYPES) expect(paymentEventResource(type, { id: 'x_1' })).not.toBeNull()
  })
})

describe('accountEventResource', () => {
  it('names the account for every account change, closure included', () => {
    for (const type of ACCOUNT_EVENT_TYPES) expect(accountEventResource(type, 'acct_1')).toEqual({ kind: 'account', id: 'acct_1' })
    expect(accountEventResource('v2.core.account[identity].updated', 'acct_1')).toEqual({ kind: 'account', id: 'acct_1' })
  })

  it('ignores other events and events without an account', () => {
    expect(accountEventResource('v2.core.account_person.created', 'acct_1')).toBeNull()
    expect(accountEventResource('v2.core.account.updated', null)).toBeNull()
  })
})

describe('sessionState', () => {
  it('reads paid, open and expired sessions', () => {
    expect(sessionState({ status: 'complete', payment_status: 'paid' })).toBe('paid')
    expect(sessionState({ status: 'open', payment_status: 'unpaid' })).toBe('open')
    expect(sessionState({ status: 'expired', payment_status: 'unpaid' })).toBe('expired')
  })

  it('tells a delayed payment still settling from one that failed, by its payment intent', () => {
    expect(sessionState({ status: 'complete', payment_status: 'unpaid', payment_intent: { status: 'processing' } })).toBe('processing')
    expect(sessionState({ status: 'complete', payment_status: 'unpaid', payment_intent: { status: 'requires_payment_method' } })).toBe('failed')
    expect(sessionState({ status: 'complete', payment_status: 'unpaid', payment_intent: { status: 'canceled' } })).toBe('failed')
    // Without the intent expanded it can't fail anything
    expect(sessionState({ status: 'complete', payment_status: 'unpaid', payment_intent: 'pi_1' })).toBe('processing')
  })
})

describe('accountStatus', () => {
  const account = (overrides: Partial<V2AccountLike> = {}): V2AccountLike => ({
    id: 'acct_test',
    livemode: false,
    configuration: { merchant: { capabilities: { card_payments: { status: 'active' }, stripe_balance: { payouts: { status: 'active' } } } } },
    requirements: { entries: [] },
    ...overrides,
  })

  it('reads an onboarded account as ready', () => {
    expect(accountStatus(account())).toEqual({
      accountId: 'acct_test', livemode: false, chargesEnabled: true, payoutsEnabled: true, detailsSubmitted: true,
      cardPaymentsStatus: 'active', requirementsDue: [], closed: false,
    })
  })

  it('lists what the business still owes, not what Stripe is reviewing or what is due later', () => {
    const status = accountStatus(account({
      configuration: { merchant: { capabilities: { card_payments: { status: 'restricted' } } } },
      requirements: {
        entries: [
          { description: 'Bank account', awaiting_action_from: 'user', minimum_deadline: { status: 'currently_due' } },
          { description: 'Bank account', awaiting_action_from: 'user', minimum_deadline: { status: 'past_due' } },
          { description: 'ID check', awaiting_action_from: 'stripe', minimum_deadline: { status: 'currently_due' } },
          { description: 'Tax form', awaiting_action_from: 'user', minimum_deadline: { status: 'eventually_due' } },
        ],
      },
    }))
    expect(status).toMatchObject({ chargesEnabled: false, payoutsEnabled: false, detailsSubmitted: false, requirementsDue: ['Bank account'] })
  })

  it('treats a new account with no merchant configuration yet as not submitted', () => {
    expect(accountStatus(account({ configuration: {} }))).toMatchObject({ chargesEnabled: false, detailsSubmitted: false, cardPaymentsStatus: null })
  })

  it('turns everything off for a closed account', () => {
    expect(accountStatus(account({ closed: true }))).toMatchObject({ chargesEnabled: false, payoutsEnabled: false, closed: true })
  })
})
