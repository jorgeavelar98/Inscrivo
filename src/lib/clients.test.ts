import { describe, expect, it } from 'vitest'
import { getClientStats, subscriptionBadge, type Client } from './clients'

function client(overrides: Partial<Client> = {}): Client {
  return {
    slug: 'x',
    name: 'X',
    owner_name: null,
    owner_emails: [],
    owner_phone: null,
    preview_url: null,
    custom_domain: null,
    lead_status: 'active',
    notes: null,
    created_at: null,
    status: 'active',
    plan: 'custom',
    vertical: 'food',
    member_count: 1,
    staff_count: 0,
    booking_count: 0,
    billing_state: 'demo',
    billing_lapse_at: null,
    locked_at: null,
    offer_plan: null,
    offer_monthly_cents: null,
    offer_setup_cents: null,
    deposit_fee_bps: 0,
    subscription: null,
    ...overrides,
  }
}

describe('getClientStats', () => {
  it('counts monthly revenue only from subscriptions that are paying', () => {
    const stats = getClientStats([
      client({ subscription: { status: 'active', plan: 'pro', monthlyCents: 19900 } }),
      client({ subscription: { status: 'trialing', plan: 'basic', monthlyCents: 6900 } }),
      client({ subscription: { status: 'past_due', plan: 'standard', monthlyCents: 9900 }, billing_lapse_at: '2026-12-30T00:00:00Z' }),
      client({ subscription: { status: 'canceled', plan: 'custom', monthlyCents: 2500 } }),
      client({ subscription: { status: 'incomplete', plan: 'custom', monthlyCents: 5000 } }),
      client(),
    ])
    expect(stats.payingSubscriptions).toBe(2)
    expect(stats.mrrCents).toBe(19900 + 6900)
  })

  it('counts a business as overdue while its countdown runs or it is locked', () => {
    const stats = getClientStats([
      client({ billing_lapse_at: '2026-12-30T00:00:00Z' }),
      client({ locked_at: '2026-12-01T00:00:00Z', billing_lapse_at: '2026-12-01T00:00:00Z' }),
      client(),
    ])
    expect(stats.overdue).toBe(2)
  })

  it('counts lifecycle statuses', () => {
    const stats = getClientStats([client(), client({ lead_status: 'demo_sent' }), client({ lead_status: 'prospect' })])
    expect(stats.activeClients).toBe(1)
    expect(stats.demosSent).toBe(1)
  })
})

describe('subscriptionBadge', () => {
  it('reads a status by what it means for billing', () => {
    expect(subscriptionBadge('active').label).toBe('Paying')
    expect(subscriptionBadge('past_due').label).toBe('Payment overdue')
    expect(subscriptionBadge('incomplete').label).toBe('Not paid yet')
    expect(subscriptionBadge('canceled').label).toBe('Ended')
  })
})
