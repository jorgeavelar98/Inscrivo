import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import type Stripe from 'stripe'
import { adminClient } from './local'

/**
 * What an operator can do about a business's billing from /ops (src/lib/billing/operator.ts and
 * its two routes), against the local stack with Stripe and email stubbed: the offer, comped and
 * demo, the lockout days (taking effect at once), the card deposit fee, the lock's site setting,
 * canceling, the link to the owner; each validated, each written to the business's activity log
 * with the operator's address; and the routes refuse anyone who isn't an operator.
 */
type Sent = { to: string; subject: string }
const mocks = vi.hoisted(() => ({
  access: { status: 'operator', email: 'ops-test@example.com' } as { status: string; email?: string },
  send: vi.fn<(email: Sent) => Promise<{ sent: boolean }>>(async () => ({ sent: true })),
  /** While set, queueing billing emails fails the way a database hiccup would */
  failEmails: false,
}))
vi.mock('@/lib/billing/email-jobs', async (original) => {
  const actual = await original<typeof import('@/lib/billing/email-jobs')>()
  return {
    ...actual,
    sendBillingEmails: async (...args: Parameters<typeof actual.sendBillingEmails>) => {
      if (mocks.failEmails) throw new Error('could not queue')
      return actual.sendBillingEmails(...args)
    },
  }
})
vi.mock('@/lib/supabase/admin', async () => {
  const { adminClient: local } = await import('./local')
  return { createAdminClient: () => local() }
})
vi.mock('@/lib/email/send', () => ({ sendEmail: mocks.send }))
vi.mock('@/lib/cache', async (original) => ({ ...(await original<object>()), expireBusiness: () => {}, cachedRead: <T,>(fn: T) => fn }))
vi.mock('next/cache', async (original) => ({ ...(await original<object>()), revalidateTag: () => {} }))
vi.mock('@/lib/operator-auth', () => ({
  getOperatorAccess: async () => mocks.access,
  operatorApiError: async () => (mocks.access.status === 'operator' ? null : Response.json({ error: 'Forbidden' }, { status: 403 })),
}))

const subscriptions = new Map<string, Record<string, unknown>>()
/** The customer's open Checkout pages, so a changed offer can be seen closing them */
const openSessions = new Map<string, string[]>()
const stripeStub = {
  checkout: {
    sessions: {
      list: vi.fn(({ customer }: { customer: string }) => ({
        async *[Symbol.asyncIterator]() {
          for (const id of openSessions.get(customer) ?? []) yield { id }
        },
      })),
      expire: vi.fn(async (id: string) => {
        for (const [customer, ids] of openSessions) openSessions.set(customer, ids.filter((x) => x !== id))
        return { id, status: 'expired' }
      }),
    },
  },
  subscriptions: {
    retrieve: vi.fn(async (id: string) => subscriptions.get(id)),
    update: vi.fn(async (id: string, params: { cancel_at_period_end?: boolean }) => {
      const sub = subscriptions.get(id)!
      if (params.cancel_at_period_end) sub.cancel_at = Math.floor((Date.now() + 20 * DAY) / 1000)
      return sub
    }),
    cancel: vi.fn(async (id: string) => {
      const sub = subscriptions.get(id)!
      sub.status = 'canceled'
      sub.ended_at = Math.floor(Date.now() / 1000)
      return sub
    }),
  },
}
const handle = { stripe: stripeStub as unknown as Stripe, config: { livemode: false, secretKey: 'sk_test_unused', connectWebhookSecret: null, accountEventsSecret: null, billingWebhookSecret: null } }
vi.mock('@/lib/payments/stripe', async (original) => ({ ...(await original<object>()), getStripe: () => handle }))

const { runOperatorBillingAction } = await import('@/lib/billing/operator')
const { POST } = await import('@/app/api/operator/billing/route')
const { PATCH } = await import('@/app/api/operator/platform/route')
const { loadBillingPanel } = await import('@/lib/billing/operator-data')

const admin = adminClient()
const DAY = 86_400_000
const OWNER = 'owner-billing-operator@example.com'
const OPS = 'ops-test@example.com'
const businesses: string[] = []
let platformBefore: { lockout_days: number; lock_takes_site_down: boolean; stripe_tax: boolean; billing_livemode: boolean }

async function makeBusiness() {
  const id = crypto.randomUUID()
  const slug = `bop-${id.slice(0, 8)}`
  const { error } = await admin.from('businesses').insert({ id, slug, name: 'Operator Billing', vertical: 'services', timezone: 'America/Los_Angeles', contact: { email: OWNER, phone: null } })
  if (error) throw new Error(error.message)
  businesses.push(id)
  return { id, slug }
}
const run = (slug: string, input: Record<string, unknown>) => runOperatorBillingAction(slug, input, OPS)
const billing = async (id: string) => (await admin.from('business_billing').select('*').eq('business_id', id).single()).data!
const offerOf = async (id: string) => (await admin.from('billing_offers').select('*').eq('business_id', id).maybeSingle()).data
/**
 * The log entries of `action` about a business: an operator's own changes in the operator log
 * (platform_activity, which the business's members can't read), billing events in the business's.
 */
const log = async (id: string, action: string) =>
  action.startsWith('operator.') || action === 'business.settings'
    ? (await admin.from('platform_activity').select('actor_email, details').eq('business_id', id).eq('action', action).order('created_at')).data ?? []
    : (await admin.from('business_activity').select('actor_email, via, details').eq('business_id', id).eq('action', action)).data ?? []
const post = (body: unknown) => POST(new Request('http://localhost/api/operator/billing', { method: 'POST', body: JSON.stringify(body) }) as never)

beforeAll(async () => {
  platformBefore = (await admin.from('platform_settings').select('lockout_days, lock_takes_site_down, stripe_tax, billing_livemode').single()).data!
})
beforeEach(async () => {
  mocks.access = { status: 'operator', email: OPS }
  mocks.send.mockClear()
  subscriptions.clear()
  await admin.from('platform_settings').update({ lockout_days: 14, lock_takes_site_down: false, billing_livemode: false }).eq('id', true)
})
afterAll(async () => {
  await admin.from('platform_settings').update(platformBefore).eq('id', true)
  if (businesses.length) {
    await admin.from('notification_log').delete().in('business_id', businesses)
    await admin.from('businesses').delete().in('id', businesses)
  }
  await admin.from('platform_activity').delete().eq('actor_email', OPS)
})

describe('the offer', () => {
  it('offers a custom plan, offers again (a new version), and takes the offer back', async () => {
    const b = await makeBusiness()
    expect(await run(b.slug, { action: 'set_offer', offer: { plan: 'custom', monthlyCents: 4900, setupCents: 15000 } })).toEqual({ ok: true })
    expect(await offerOf(b.id)).toMatchObject({ plan: 'custom', monthly_cents: 4900, setup_cents: 15000, version: 1, created_by: OPS })
    expect((await billing(b.id)).billing_state).toBe('offered')
    expect(await run(b.slug, { action: 'set_offer', offer: { plan: 'custom', monthlyCents: 3900, setupCents: null } })).toEqual({ ok: true })
    expect(await offerOf(b.id)).toMatchObject({ monthly_cents: 3900, setup_cents: null, version: 2 })
    expect(await log(b.id, 'operator.billing.offer')).toHaveLength(2)
    expect((await log(b.id, 'operator.billing.offer'))[0]).toMatchObject({ actor_email: OPS })
    // The business's own members read business_activity: nothing the operator did is there
    expect((await admin.from('business_activity').select('id').eq('business_id', b.id).like('action', 'operator.%')).data).toEqual([])
    expect(await run(b.slug, { action: 'remove_offer' })).toEqual({ ok: true })
    expect(await offerOf(b.id)).toBeNull()
    expect((await billing(b.id)).billing_state).toBe('demo')
  })

  it('closes the owner’s open checkout pages, so last week’s price can’t still be paid', async () => {
    const b = await makeBusiness()
    const customer = `cus_bop_${b.id.slice(0, 10)}`
    await admin.from('billing_customers').insert({ business_id: b.id, livemode: false, stripe_customer_id: customer })
    await run(b.slug, { action: 'set_offer', offer: { plan: 'custom', monthlyCents: 5000, setupCents: null } })
    // The owner opens Checkout at $50, then the operator raises the offer
    openSessions.set(customer, ['cs_old'])
    expect(await run(b.slug, { action: 'set_offer', offer: { plan: 'custom', monthlyCents: 8000, setupCents: null } })).toEqual({ ok: true })
    expect(stripeStub.checkout.sessions.expire).toHaveBeenCalledWith('cs_old')
    expect(openSessions.get(customer)).toEqual([])
    // Taking the offer back closes them too
    openSessions.set(customer, ['cs_newer'])
    expect(await run(b.slug, { action: 'remove_offer' })).toEqual({ ok: true })
    expect(openSessions.get(customer)).toEqual([])
  })

  it('offers a fixed plan with no amounts (they are Stripe’s), and refuses typed ones or a custom offer without a price', async () => {
    const b = await makeBusiness()
    expect(await run(b.slug, { action: 'set_offer', offer: { plan: 'standard' } })).toEqual({ ok: true })
    expect(await offerOf(b.id)).toMatchObject({ plan: 'standard', monthly_cents: null, setup_cents: null })
    expect(await run(b.slug, { action: 'set_offer', offer: { plan: 'standard', monthlyCents: 100 } })).toMatchObject({ ok: false, status: 400 })
    expect(await run(b.slug, { action: 'set_offer', offer: { plan: 'custom' } })).toMatchObject({ ok: false, status: 400 })
    expect(await run(b.slug, { action: 'set_offer', offer: { plan: 'custom', monthlyCents: 50 } })).toMatchObject({ ok: false, status: 400 })
    expect(await offerOf(b.id)).toMatchObject({ plan: 'standard' })
  })

  it('leaves a business that pays alone: no new offer, no comping, no demo', async () => {
    const b = await makeBusiness()
    await admin.from('billing_subscriptions').insert({
      business_id: b.id, livemode: false, stripe_customer_id: 'cus_op', stripe_subscription_id: `sub_op_${b.id.slice(0, 6)}`, status: 'active', plan: 'custom', monthly_cents: 2000, currency: 'usd',
      stripe_created_at: new Date().toISOString(), stripe_synced_at: new Date().toISOString(),
    })
    await admin.from('business_billing').update({ billing_state: 'subscribed' }).eq('business_id', b.id)
    expect(await run(b.slug, { action: 'set_offer', offer: { plan: 'custom', monthlyCents: 1000 } })).toMatchObject({ ok: false, error: 'has_subscription', status: 409 })
    expect(await run(b.slug, { action: 'comp', plan: 'pro' })).toMatchObject({ ok: false, error: 'has_subscription' })
    expect(await run(b.slug, { action: 'demo' })).toMatchObject({ ok: false, error: 'has_subscription' })
    expect((await billing(b.id)).billing_state).toBe('subscribed')
  })

  it('marks a business comped on a plan (its entitlements), and back to demo, clearing any lapse', async () => {
    const b = await makeBusiness()
    await admin.from('business_billing').update({ billing_lapse_at: new Date().toISOString() }).eq('business_id', b.id)
    expect(await run(b.slug, { action: 'comp', plan: 'pro' })).toEqual({ ok: true })
    expect((await billing(b.id))).toMatchObject({ billing_state: 'comped', billing_lapse_at: null, locked_at: null })
    expect((await admin.from('businesses').select('plan').eq('id', b.id).single()).data!.plan).toBe('pro')
    expect(await run(b.slug, { action: 'demo' })).toEqual({ ok: true })
    expect((await billing(b.id)).billing_state).toBe('demo')
    expect(await log(b.id, 'operator.billing.comp')).toHaveLength(1)
  })

  // The review's finding: Back to demo kept the offer, and the owner could still pay what was withdrawn
  it('back to demo and comped take the offer away, so the owner has nothing left to subscribe to', async () => {
    for (const move of [{ action: 'demo' }, { action: 'comp', plan: 'standard' }] as const) {
      const b = await makeBusiness()
      expect(await run(b.slug, { action: 'set_offer', offer: { plan: 'custom', monthlyCents: 4900 } })).toEqual({ ok: true })
      expect(await run(b.slug, move)).toEqual({ ok: true })
      expect(await offerOf(b.id)).toBeNull()
      const panel = (await loadBillingPanel(b.slug))!
      expect(panel.moves.send_link).toEqual({ allowed: false, refusal: 'no_offer' })
      expect(await run(b.slug, { action: 'send_link' })).toMatchObject({ ok: false, error: 'no_offer' })
    }
  })

  it('emails the owner the link while there is an offer, and never otherwise', async () => {
    const b = await makeBusiness()
    expect(await run(b.slug, { action: 'send_link' })).toMatchObject({ ok: false, error: 'no_offer' })
    await run(b.slug, { action: 'set_offer', offer: { plan: 'custom', monthlyCents: 4900 } })
    expect(await run(b.slug, { action: 'send_link' })).toEqual({ ok: true })
    expect(mocks.send.mock.calls.map(([e]) => [e.to, e.subject])).toEqual([[OWNER, 'Your plan is ready']])
  })
})

describe('the numbers', () => {
  it('sets the lockout days, and a lock follows at once: fewer days lock a late business, more lift the lock', async () => {
    const b = await makeBusiness()
    await admin.from('billing_subscriptions').insert({
      business_id: b.id, livemode: false, stripe_customer_id: 'cus_op2', stripe_subscription_id: `sub_op2_${b.id.slice(0, 6)}`, status: 'past_due', plan: 'custom', monthly_cents: 2000, currency: 'usd',
      stripe_created_at: new Date().toISOString(), stripe_synced_at: new Date().toISOString(),
    })
    await admin.from('business_billing').update({ billing_state: 'subscribed', billing_lapse_at: new Date(Date.now() - 10 * DAY).toISOString() }).eq('business_id', b.id)
    expect((await billing(b.id)).locked_at).toBeNull()
    expect(await run(b.slug, { action: 'set_lockout_days', days: 5 })).toEqual({ ok: true })
    expect(await billing(b.id)).toMatchObject({ lockout_days: 5, locked_at: expect.any(String) })
    expect(await run(b.slug, { action: 'set_lockout_days', days: 30 })).toEqual({ ok: true })
    expect((await billing(b.id)).locked_at).toBeNull()
    expect(await run(b.slug, { action: 'set_lockout_days', days: null })).toEqual({ ok: true })
    expect((await billing(b.id)).lockout_days).toBeNull()
    // Each change logged with what it was and what it became, in the operator log
    expect((await log(b.id, 'business.settings')).map((e) => e.details)).toEqual([
      { lockout_days: { from: null, to: 5 } },
      { lockout_days: { from: 5, to: 30 } },
      { lockout_days: { from: 30, to: null } },
    ])
    // Refused: not a whole number of days in range
    for (const days of [-1, 366, 1.5]) expect(await run(b.slug, { action: 'set_lockout_days', days })).toMatchObject({ ok: false, status: 400 })
  })

  it('sets the card deposit fee in basis points (0 to 25%), and whether a lock takes the site down', async () => {
    const b = await makeBusiness()
    expect(await run(b.slug, { action: 'set_deposit_fee', bps: 150 })).toEqual({ ok: true })
    expect((await billing(b.id)).deposit_fee_bps).toBe(150)
    expect(await log(b.id, 'business.settings')).toEqual([{ actor_email: OPS, details: { deposit_fee_bps: { from: 0, to: 150 } } }])
    for (const bps of [-1, 2501, 1.5, 'x']) expect(await run(b.slug, { action: 'set_deposit_fee', bps })).toMatchObject({ ok: false, status: 400 })
    expect((await billing(b.id)).deposit_fee_bps).toBe(150)
    for (const value of [true, false, null]) {
      expect(await run(b.slug, { action: 'set_lock_takes_site_down', value })).toEqual({ ok: true })
      expect((await billing(b.id)).lock_takes_site_down).toBe(value)
    }
  })
})

describe('cancel', () => {
  async function paying(status = 'active') {
    const b = await makeBusiness()
    const sub = `sub_cancel_${b.id.slice(0, 8)}`
    await admin.from('billing_customers').insert({ business_id: b.id, livemode: false, stripe_customer_id: `cus_c_${b.id.slice(0, 8)}` })
    subscriptions.set(sub, {
      id: sub, object: 'subscription', livemode: false, status, currency: 'usd', created: Math.floor(Date.now() / 1000), customer: `cus_c_${b.id.slice(0, 8)}`, cancel_at: null, ended_at: null, latest_invoice: 'in_c',
      metadata: { business_id: b.id, plan: 'custom' }, items: { data: [{ current_period_end: Math.floor((Date.now() + 20 * DAY) / 1000), price: { id: 'price_c', unit_amount: 2000, lookup_key: null } }] },
    })
    const { processStripeEvent } = await import('@/lib/payments/webhook-events')
    await processStripeEvent(handle, { id: `evt_bop_${sub}`, type: 'customer.subscription.created', livemode: false, account: null, ref: { kind: 'subscription', id: sub } })
    return { b, sub }
  }

  it('cancels at the period end: Stripe is asked, and what it says is stored at once', async () => {
    const { b, sub } = await paying()
    expect(await run(b.slug, { action: 'cancel', when: 'period_end' })).toEqual({ ok: true })
    expect(stripeStub.subscriptions.update).toHaveBeenCalledWith(sub, { cancel_at_period_end: true })
    expect((await admin.from('billing_subscriptions').select('status, cancel_at').eq('stripe_subscription_id', sub).single()).data).toMatchObject({ status: 'active', cancel_at: expect.any(String) })
    expect(await log(b.id, 'operator.billing.cancel')).toHaveLength(1)
  })

  it('cancels now: the subscription ends and the lapse clock starts', async () => {
    const { b, sub } = await paying()
    expect(await run(b.slug, { action: 'cancel', when: 'now' })).toEqual({ ok: true })
    expect(stripeStub.subscriptions.cancel).toHaveBeenCalledWith(sub)
    expect((await admin.from('billing_subscriptions').select('status').eq('stripe_subscription_id', sub).single()).data!.status).toBe('canceled')
    expect((await billing(b.id)).billing_lapse_at).not.toBeNull()
  })

  // The review's finding: the emails after a cancel failing used to answer stripe_failed for a
  // subscription Stripe had canceled, and the operator's retry found nothing to cancel
  it('answers ok once Stripe has canceled, though the emails that follow fail, and leaves them to the tick', async () => {
    const { b, sub } = await paying()
    stripeStub.subscriptions.cancel.mockClear()
    mocks.failEmails = true
    try {
      expect(await run(b.slug, { action: 'cancel', when: 'now' })).toEqual({ ok: true })
    } finally {
      mocks.failEmails = false
    }
    expect(stripeStub.subscriptions.cancel).toHaveBeenCalledTimes(1)
    expect((await admin.from('billing_subscriptions').select('status').eq('stripe_subscription_id', sub).single()).data!.status).toBe('canceled')
    expect(await log(b.id, 'operator.billing.cancel')).toHaveLength(1)
    // What wasn't said is still owed: the business stays marked for the announce step
    expect((await admin.from('business_billing').select('announce_due_at').eq('business_id', b.id).single()).data!.announce_due_at).not.toBeNull()
  })

  // The review's finding: a canceled subscriber stayed `subscribed`, and set_offer refused it, so the
  // panel's "cancel it, then offer again" could never be done
  it('offers a new price once the subscription is canceled; the business stays subscribed, and the owner can pay it', async () => {
    const { b } = await paying()
    expect(await run(b.slug, { action: 'set_offer', offer: { plan: 'custom', monthlyCents: 1000 } })).toMatchObject({ ok: false, error: 'has_subscription' })
    expect(await run(b.slug, { action: 'cancel', when: 'now' })).toEqual({ ok: true })
    expect(await run(b.slug, { action: 'set_offer', offer: { plan: 'custom', monthlyCents: 3900 } })).toEqual({ ok: true })
    expect(await offerOf(b.id)).toMatchObject({ monthly_cents: 3900 })
    // Still subscribed: the countdown the cancel started keeps running until it pays again
    expect(await billing(b.id)).toMatchObject({ billing_state: 'subscribed', billing_lapse_at: expect.any(String) })
    expect((await loadBillingPanel(b.slug))!.moves.send_link).toEqual({ allowed: true, next: 'subscribed' })
    // The review's finding: the link was refused by nothing and dropped by its email, which still
    // asked for `offered`; both follow canSubscribe now, so it arrives
    mocks.send.mockClear()
    expect(await run(b.slug, { action: 'send_link' })).toEqual({ ok: true })
    expect(mocks.send.mock.calls.map(([e]) => [e.to, e.subject])).toEqual([[OWNER, 'Your plan is ready']])
  })

  it('refuses a business with nothing to cancel, and answers a Stripe failure without changing anything', async () => {
    const empty = await makeBusiness()
    expect(await run(empty.slug, { action: 'cancel', when: 'now' })).toMatchObject({ ok: false, error: 'no_subscription', status: 409 })
    const { b, sub } = await paying()
    stripeStub.subscriptions.cancel.mockRejectedValueOnce(new Error('Stripe is down'))
    expect(await run(b.slug, { action: 'cancel', when: 'now' })).toMatchObject({ ok: false, error: 'stripe_failed', status: 502 })
    expect((await admin.from('billing_subscriptions').select('status').eq('stripe_subscription_id', sub).single()).data!.status).toBe('active')
    expect(await log(b.id, 'operator.billing.cancel')).toHaveLength(0)
  })
})

describe('the routes', () => {
  it('refuse anyone who is not an operator, and do nothing', async () => {
    const b = await makeBusiness()
    mocks.access = { status: 'forbidden' }
    expect((await post({ slug: b.slug, action: 'set_deposit_fee', bps: 500 })).status).toBe(403)
    expect((await PATCH(new Request('http://localhost/api/operator/platform', { method: 'PATCH', body: JSON.stringify({ lockoutDays: 3 }) }) as never)).status).toBe(403)
    expect((await billing(b.id)).deposit_fee_bps).toBe(0)
    expect((await admin.from('platform_settings').select('lockout_days').single()).data!.lockout_days).toBe(14)
  })

  it('apply a business change as the operator, naming no unknown business and no unknown action', async () => {
    const b = await makeBusiness()
    expect((await post({ slug: b.slug, action: 'set_deposit_fee', bps: 500 })).status).toBe(200)
    expect((await billing(b.id)).deposit_fee_bps).toBe(500)
    expect((await post({ slug: 'no-such-business', action: 'demo' })).status).toBe(404)
    expect((await post({ slug: b.slug, action: 'delete_everything' })).status).toBe(400)
    expect((await post({ action: 'demo' })).status).toBe(400)
  })

  // The review's finding: switching the mode left every business as the old mode's subscriptions
  // made it, so a countdown started by a test subscription went on to lock it in live mode
  it('switching the billing mode recomputes every business from that mode’s subscriptions, both ways', async () => {
    const patch = (body: unknown) => PATCH(new Request('http://localhost/api/operator/platform', { method: 'PATCH', body: JSON.stringify(body) }) as never)
    const late = new Date(Date.now() - 20 * DAY).toISOString()
    // A: overdue and locked on a test subscription, no offer. B: offered, with a live subscription.
    const a = await makeBusiness()
    await admin.from('billing_subscriptions').insert({
      business_id: a.id, livemode: false, stripe_customer_id: 'cus_mode_a', stripe_subscription_id: `sub_mode_a_${a.id.slice(0, 6)}`, status: 'past_due', plan: 'custom', monthly_cents: 2000, currency: 'usd',
      lapse_since: late, stripe_created_at: late, stripe_synced_at: new Date().toISOString(),
    })
    await admin.from('business_billing').update({ billing_state: 'subscribed', billing_lapse_at: late, locked_at: new Date().toISOString() }).eq('business_id', a.id)
    const b = await makeBusiness()
    await run(b.slug, { action: 'set_offer', offer: { plan: 'custom', monthlyCents: 4900 } })
    await admin.from('billing_subscriptions').insert({
      business_id: b.id, livemode: true, stripe_customer_id: 'cus_mode_b', stripe_subscription_id: `sub_mode_b_${b.id.slice(0, 6)}`, status: 'active', plan: 'pro', monthly_cents: 4900, currency: 'usd',
      stripe_created_at: late, stripe_synced_at: new Date().toISOString(),
    })
    await admin.from('platform_settings').update({ billing_livemode: false }).eq('id', true)

    expect((await patch({ billingLivemode: true })).status).toBe(200)
    expect(await billing(a.id)).toMatchObject({ billing_state: 'demo', billing_lapse_at: null, locked_at: null })
    expect(await billing(b.id)).toMatchObject({ billing_state: 'subscribed', billing_lapse_at: null })
    expect(await log(a.id, 'billing.unsubscribed')).toHaveLength(1)
    // Back to test: A owes again from when its test subscription lapsed, and locks; B is offered again
    expect((await patch({ billingLivemode: false })).status).toBe(200)
    expect(await billing(a.id)).toMatchObject({ billing_state: 'subscribed', locked_at: expect.any(String) })
    expect(new Date((await billing(a.id)).billing_lapse_at!).getTime()).toBe(new Date(late).getTime())
    expect(await billing(b.id)).toMatchObject({ billing_state: 'offered', billing_lapse_at: null, locked_at: null })
  })

  // The review's finding: the route re-derived after saving the mode, so a failure in between was
  // never retried. The recompute is the change's own trigger now: any writer, one transaction
  it('switching the mode by any writer, not only the route, recomputes businesses in the same statement', async () => {
    const a = await makeBusiness()
    const late = new Date(Date.now() - 20 * DAY).toISOString()
    await admin.from('billing_subscriptions').insert({
      business_id: a.id, livemode: false, stripe_customer_id: 'cus_trig_a', stripe_subscription_id: `sub_trig_a_${a.id.slice(0, 6)}`, status: 'past_due', plan: 'custom', monthly_cents: 2000, currency: 'usd',
      lapse_since: late, stripe_created_at: late, stripe_synced_at: new Date().toISOString(),
    })
    await admin.from('business_billing').update({ billing_state: 'subscribed', billing_lapse_at: late }).eq('business_id', a.id)
    await admin.from('platform_settings').update({ billing_livemode: false }).eq('id', true)
    await admin.from('platform_settings').update({ billing_livemode: true }).eq('id', true)
    expect(await billing(a.id)).toMatchObject({ billing_state: 'demo', billing_lapse_at: null, locked_at: null })
    await admin.from('platform_settings').update({ billing_livemode: false }).eq('id', true)
    // Back in test mode it owes from when it lapsed, and the locks were brought in line too
    expect(await billing(a.id)).toMatchObject({ billing_state: 'subscribed', locked_at: expect.any(String) })
  })

  it('change the platform defaults, validated and logged with who and what', async () => {
    const patch = (body: unknown) => PATCH(new Request('http://localhost/api/operator/platform', { method: 'PATCH', body: JSON.stringify(body) }) as never)
    const res = await patch({ lockoutDays: 7, lockTakesSiteDown: true })
    expect(res.status).toBe(200)
    expect((await admin.from('platform_settings').select('lockout_days, lock_takes_site_down').single()).data).toEqual({ lockout_days: 7, lock_takes_site_down: true })
    const { data } = await admin.from('platform_activity').select('actor_email, action, details').eq('actor_email', OPS).order('created_at', { ascending: false }).limit(1)
    expect(data![0]).toMatchObject({ action: 'platform.settings', details: { lockout_days: { from: 14, to: 7 }, lock_takes_site_down: { from: false, to: true } } })
    for (const body of [{ lockoutDays: -1 }, { lockoutDays: 1000 }, { lockTakesSiteDown: 'yes' }, { surprise: 1 }]) expect((await patch(body)).status).toBe(400)
    // Nothing changed: nothing logged
    const before = (await admin.from('platform_activity').select('id', { count: 'exact', head: true }).eq('actor_email', OPS)).count
    await patch({ lockoutDays: 7 })
    expect((await admin.from('platform_activity').select('id', { count: 'exact', head: true }).eq('actor_email', OPS)).count).toBe(before)
  })
})

describe('the billing page’s data', () => {
  it('shows the state, the offer, the subscriptions with the extra ones named, and the days in force', async () => {
    const b = await makeBusiness()
    expect(await loadBillingPanel('no-such-business')).toBeNull()
    await run(b.slug, { action: 'set_offer', offer: { plan: 'custom', monthlyCents: 4900, setupCents: null } })
    await run(b.slug, { action: 'set_lockout_days', days: 20 })
    for (const [n, created] of [['a', 10], ['b', 2]] as const) {
      await admin.from('billing_subscriptions').insert({
        business_id: b.id, livemode: false, stripe_customer_id: 'cus_panel', stripe_subscription_id: `sub_panel_${n}_${b.id.slice(0, 6)}`, status: 'active', plan: 'custom', monthly_cents: 4900, currency: 'usd',
        stripe_created_at: new Date(Date.now() - created * DAY).toISOString(), stripe_synced_at: new Date().toISOString(),
      })
    }
    const panel = await loadBillingPanel(b.slug)
    expect(panel).toMatchObject({ slug: b.slug, state: 'offered', banner: 'ok', lockoutDays: 20, lockoutDaysInForce: 20, offer: { plan: 'custom', monthlyCents: 4900 }, livemode: false })
    expect(panel!.subscriptions.map((s) => s.id)).toEqual([`sub_panel_a_${b.id.slice(0, 6)}`, `sub_panel_b_${b.id.slice(0, 6)}`])
    expect(panel!.extraIds).toEqual([`sub_panel_b_${b.id.slice(0, 6)}`])
    expect(panel!.platform.lockoutDays).toBe(14)
  })
})
