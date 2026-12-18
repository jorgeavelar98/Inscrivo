import type Stripe from 'stripe'
import { describe, expect, it } from 'vitest'
import { subscriptionRecord } from './record'

const NOW = new Date('2026-12-20T12:00:00Z')
const sec = (iso: string) => Math.floor(new Date(iso).getTime() / 1000)

function sub(overrides: Record<string, unknown> = {}, item: Record<string, unknown> = {}): Stripe.Subscription {
  return {
    id: 'sub_1', livemode: false, status: 'active', currency: 'usd', created: sec('2026-12-01T00:00:00Z'), customer: 'cus_1',
    cancel_at: null, ended_at: null, metadata: { business_id: 'b1', plan: 'custom', offer_id: 'of_1' },
    items: { data: [{ current_period_end: sec('2027-01-01T00:00:00Z'), price: { id: 'price_1', unit_amount: 2500, lookup_key: null }, ...item }] },
    ...overrides,
  } as unknown as Stripe.Subscription
}

describe('subscriptionRecord', () => {
  it('stores what Stripe says: status, price, period, plan and offer', () => {
    expect(subscriptionRecord(sub(), 'b1', NOW)).toEqual({
      business_id: 'b1', livemode: false, customer_id: 'cus_1', subscription_id: 'sub_1', price_id: 'price_1', plan: 'custom', monthly_cents: 2500, currency: 'usd',
      status: 'active', created_at: '2026-12-01T00:00:00.000Z', current_period_end: '2027-01-01T00:00:00.000Z', cancel_at: null, ended_at: null, lapse_since: null,
      offer_id: 'of_1', offer_version: null, latest_invoice_id: null, synced_at: NOW.toISOString(),
    })
  })

  it('keeps the offer version the checkout was made at, and the invoice the payment state is about', () => {
    const r = subscriptionRecord(sub({ metadata: { offer_id: 'of_1', offer_version: '3' }, latest_invoice: 'in_1' }), 'b1', NOW)
    expect(r.offer_version).toBe(3)
    expect(r.latest_invoice_id).toBe('in_1')
    expect(subscriptionRecord(sub({ latest_invoice: { id: 'in_2' } }), 'b1', NOW).latest_invoice_id).toBe('in_2')
  })

  it('ignores an offer version that is not a whole number above zero', () => {
    for (const offer_version of ['0', '-1', '1.5', 'x', '']) {
      expect(subscriptionRecord(sub({ metadata: { offer_version } }), 'b1', NOW).offer_version).toBeNull()
    }
  })

  it('takes the customer from an expanded customer too', () => {
    expect(subscriptionRecord(sub({ customer: { id: 'cus_9' } }), 'b1', NOW).customer_id).toBe('cus_9')
  })

  it('knows a fixed plan by its price’s lookup key when the metadata is missing', () => {
    const r = subscriptionRecord(sub({ metadata: {} }, { price: { id: 'price_s', unit_amount: 9900, lookup_key: 'inscrivo_standard_monthly' } }), 'b1', NOW)
    expect(r).toMatchObject({ plan: 'standard', offer_id: null })
    expect(subscriptionRecord(sub({ metadata: { plan: 'enterprise' } }), 'b1', NOW).plan).toBeNull()
  })

  it('starts the lapse clock when the payment is overdue, and not for a live or unfinished one', () => {
    expect(subscriptionRecord(sub({ status: 'past_due' }), 'b1', NOW).lapse_since).toBe(NOW.toISOString())
    expect(subscriptionRecord(sub({ status: 'unpaid' }), 'b1', NOW).lapse_since).toBe(NOW.toISOString())
    expect(subscriptionRecord(sub({ status: 'trialing' }), 'b1', NOW).lapse_since).toBeNull()
    expect(subscriptionRecord(sub({ status: 'incomplete' }), 'b1', NOW).lapse_since).toBeNull()
  })

  it('starts a canceled subscription’s clock on the day it ended, and reports a scheduled cancel', () => {
    const ended = subscriptionRecord(sub({ status: 'canceled', ended_at: sec('2026-12-10T00:00:00Z') }), 'b1', NOW)
    expect(ended).toMatchObject({ ended_at: '2026-12-10T00:00:00.000Z', lapse_since: '2026-12-10T00:00:00.000Z' })
    const scheduled = subscriptionRecord(sub({ cancel_at: sec('2027-01-01T00:00:00Z') }), 'b1', NOW)
    expect(scheduled).toMatchObject({ status: 'active', cancel_at: '2027-01-01T00:00:00.000Z', lapse_since: null })
  })

  it('tolerates a subscription with no items', () => {
    expect(subscriptionRecord(sub({ items: { data: [] } }), 'b1', NOW)).toMatchObject({ price_id: null, monthly_cents: null, current_period_end: null })
  })
})
