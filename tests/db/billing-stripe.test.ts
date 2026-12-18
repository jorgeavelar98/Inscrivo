import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import Stripe from 'stripe'
import { SEED, adminClient, mockRequireAccess, userIdByEmail } from './local'

/**
 * Billing against Stripe's TEST mode for real (a test clock, test cards, real Checkout sessions,
 * the real webhook route) and the local database. It is the check that what the code believes
 * Stripe's objects look like is what Stripe sends: the invoice → subscription link, the status of a
 * failed renewal, what an ended subscription says. Skipped unless `BILLING_E2E=1` and a test key
 * (`STRIPE_SECRET_KEY_TEST`) are in the environment, so `npm run test:db` stays offline; it
 * refuses a live key. Everything it makes in Stripe is deleted at the end (a test clock takes its
 * customers and subscriptions with it).
 */
const KEY = process.env.STRIPE_SECRET_KEY_TEST ?? ''
const enabled = process.env.BILLING_E2E === '1' && KEY.startsWith('sk_test_')
const SECRET = 'whsec_billing_e2e_local_only'
const DAY = 86_400_000

const mocks = vi.hoisted(() => ({ stripe: null as unknown }))
vi.mock('@/lib/supabase/admin', async () => {
  const { adminClient: local } = await import('./local')
  return { createAdminClient: () => local() }
})
vi.mock('@/lib/cache', async (original) => ({ ...(await original<object>()), expireBusiness: () => {} }))
vi.mock('@/lib/payments/stripe', async (original) => ({
  ...(await original<object>()),
  getStripe: () => ({ stripe: mocks.stripe, config: { livemode: false, secretKey: 'sk_test_unused', connectWebhookSecret: null, accountEventsSecret: null, billingWebhookSecret: SECRET } }),
  stripeMode: () => false,
}))
vi.mock('@/lib/auth/access', async () => {
  const { loadBusiness } = await import('@/lib/businesses/load')
  return {
    requireBusinessAccess: mockRequireAccess({ role: () => 'owner', userId: () => ownerId, business: async (id) => (await loadBusiness(id))! }),
  }
})

const admin = adminClient()
let ownerId = ''
const businesses: string[] = []
const stripeObjects = { clocks: [] as string[], customers: [] as string[] }
const stripe = new Stripe(enabled ? KEY : 'sk_test_unused')
mocks.stripe = stripe

async function makeBusiness(): Promise<string> {
  const id = crypto.randomUUID()
  const { error } = await admin.from('businesses').insert({ id, slug: `bstripe-${id.slice(0, 8)}`, name: 'Billing Stripe E2E', vertical: 'services', timezone: 'America/Los_Angeles' })
  if (error) throw new Error(error.message)
  businesses.push(id)
  await admin.from('business_members').insert({ business_id: id, user_id: ownerId, role: 'owner', status: 'active' })
  return id
}

const billing = async (id: string) => (await admin.from('business_billing').select('*').eq('business_id', id).single()).data!
const planOf = async (id: string) => (await admin.from('businesses').select('plan').eq('id', id).single()).data!.plan
const tickOf = async () => (await import('@/lib/billing/tick')).runBillingTick(new Date(), { deadline: new Date(Date.now() + 120_000) })

/** What Stripe would POST to /api/stripe/billing, signed with this endpoint's secret, sent to the real route. */
async function post(type: string, object: unknown) {
  const { POST } = await import('@/app/api/stripe/billing/route')
  const body = JSON.stringify({ id: `evt_e2e_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`, object: 'event', api_version: '2026-02-25', type, livemode: false, created: Math.floor(Date.now() / 1000), data: { object } })
  const signature = stripe.webhooks.generateTestHeaderString({ payload: body, secret: SECRET })
  const res = await POST(new Request('http://localhost/api/stripe/billing', { method: 'POST', body, headers: { 'stripe-signature': signature } }))
  return { status: res.status, body: await res.json() }
}

async function advance(clock: string, to: Date) {
  await stripe.testHelpers.testClocks.advance(clock, { frozen_time: Math.floor(to.getTime() / 1000) })
  for (let i = 0; i < 60; i++) {
    const c = await stripe.testHelpers.testClocks.retrieve(clock)
    if (c.status === 'ready') return
    await new Promise((r) => setTimeout(r, 1500))
  }
  throw new Error('test clock did not become ready')
}

beforeAll(async () => {
  if (!enabled) return
  ownerId = (await userIdByEmail(SEED.ownerEmail))!
  await admin.from('platform_settings').update({ billing_livemode: false, lockout_days: 14 }).eq('id', true)
}, 60_000)

afterAll(async () => {
  if (!enabled) return
  for (const clock of stripeObjects.clocks) await stripe.testHelpers.testClocks.del(clock).catch(() => null)
  for (const customer of stripeObjects.customers) await stripe.customers.del(customer).catch(() => null)
  if (businesses.length) await admin.from('businesses').delete().in('id', businesses)
  await admin.schema('inscrivo').from('stripe_events').delete().like('id', 'evt_e2e_%')
}, 120_000)

describe.skipIf(!enabled)('Settings → Plan against Stripe test mode', () => {
  it('starts Checkout for a custom offer: its monthly price and its setup fee, on the business’s own customer, with its identity in the metadata', async () => {
    const id = await makeBusiness()
    await admin.from('billing_offers').insert({ business_id: id, plan: 'custom', monthly_cents: 4900, setup_cents: 15000 })
    await admin.from('business_billing').update({ billing_state: 'offered' }).eq('business_id', id)
    const { startSubscriptionCheckout, openBillingPortal } = await import('@/lib/billing/actions')

    const started = await startSubscriptionCheckout({ businessId: id })
    expect(started).toMatchObject({ ok: true })
    if (!started.ok) return
    expect(new URL(started.data.url).host).toBe('checkout.stripe.com')

    const { data: stored } = await admin.from('billing_customers').select('stripe_customer_id').eq('business_id', id).eq('livemode', false).single()
    stripeObjects.customers.push(stored!.stripe_customer_id)
    const [session] = (await stripe.checkout.sessions.list({ customer: stored!.stripe_customer_id, status: 'open', limit: 5 })).data
    expect(session).toMatchObject({ mode: 'subscription', client_reference_id: id, metadata: { business_id: id, plan: 'custom' } })
    const lines = await stripe.checkout.sessions.listLineItems(session.id)
    expect(lines.data.map((l) => [l.amount_total, l.price?.recurring?.interval ?? 'once'])).toEqual([[4900, 'month'], [15000, 'once']])
    expect(session.amount_total).toBe(19900)

    // A second start closes the first: only one open session, always the current offer
    await admin.from('billing_offers').update({ monthly_cents: 5900, version: 2 }).eq('business_id', id)
    expect(await startSubscriptionCheckout({ businessId: id })).toMatchObject({ ok: true })
    const open = (await stripe.checkout.sessions.list({ customer: stored!.stripe_customer_id, status: 'open', limit: 5 })).data
    expect(open).toHaveLength(1)
    expect(open[0].amount_total).toBe(20900)
    await stripe.checkout.sessions.expire(open[0].id)

    // The customer opens the portal: card and invoices, with no way to cancel
    const portal = await openBillingPortal({ businessId: id })
    expect(portal).toMatchObject({ ok: true })
    if (portal.ok) expect(new URL(portal.data.url).host).toBe('billing.stripe.com')
    const configs = await stripe.billingPortal.configurations.list({ active: true, limit: 100 })
    const mine = configs.data.find((c) => c.metadata?.inscrivo === 'billing')
    expect(mine?.features.subscription_cancel.enabled).toBe(false)
  }, 60_000)

  it('refuses a business with no offer, and one that already pays', async () => {
    const id = await makeBusiness()
    const { startSubscriptionCheckout } = await import('@/lib/billing/actions')
    expect(await startSubscriptionCheckout({ businessId: id })).toMatchObject({ ok: false, error: 'no_offer' })
    await admin.from('billing_offers').insert({ business_id: id, plan: 'custom', monthly_cents: 2000 })
    await admin.from('billing_subscriptions').insert({
      business_id: id, livemode: false, stripe_customer_id: 'cus_x', stripe_subscription_id: 'sub_already', status: 'active', plan: 'custom', monthly_cents: 2000, currency: 'usd',
      stripe_created_at: new Date().toISOString(), stripe_synced_at: new Date().toISOString(),
    })
    expect(await startSubscriptionCheckout({ businessId: id })).toMatchObject({ ok: false, error: 'already_subscribed' })
  })
})

describe.skipIf(!enabled)('a subscription through its whole life, on a Stripe test clock', () => {
  it('subscribes, fails a renewal, locks after the lockout days, unlocks on payment, and ends when canceled', async () => {
    const id = await makeBusiness()
    const t0 = new Date()
    const clock = await stripe.testHelpers.testClocks.create({ frozen_time: Math.floor(t0.getTime() / 1000), name: 'billing e2e' })
    stripeObjects.clocks.push(clock.id)
    const customer = await stripe.customers.create({ name: 'Billing E2E', test_clock: clock.id, payment_method: 'pm_card_visa', invoice_settings: { default_payment_method: 'pm_card_visa' }, metadata: { business_id: id } })
    await admin.from('billing_customers').insert({ business_id: id, livemode: false, stripe_customer_id: customer.id })

    // 1. Subscribed (the way Checkout builds it: an inline monthly price on the custom product)
    const product = await (await import('@/lib/billing/stripe')).customProductId({ stripe, config: { livemode: false } } as never)
    const sub = await stripe.subscriptions.create({
      customer: customer.id,
      items: [{ price_data: { currency: 'usd', product, unit_amount: 3000, recurring: { interval: 'month' } } }],
      metadata: { business_id: id, plan: 'custom' },
    })
    expect(sub.status).toBe('active')
    expect((await post('customer.subscription.created', { id: sub.id, object: 'subscription' })).status).toBe(200)
    expect(await billing(id)).toMatchObject({ billing_state: 'subscribed', billing_lapse_at: null, locked_at: null })
    expect(await planOf(id)).toBe('custom')

    // The invoice of a real payment names its subscription where the code looks for it
    const paid = await stripe.invoices.retrieve(sub.latest_invoice as string)
    const { billingEventResource } = await import('@/lib/payments/events')
    expect(billingEventResource('invoice.paid', paid)).toEqual({ kind: 'subscription', id: sub.id })

    // 2. The card stops working; the clock reaches the renewal
    const bad = await stripe.paymentMethods.attach('pm_card_chargeCustomerFail', { customer: customer.id })
    await stripe.customers.update(customer.id, { invoice_settings: { default_payment_method: bad.id } })
    await advance(clock.id, new Date(t0.getTime() + 33 * DAY))
    const failing = await stripe.subscriptions.retrieve(sub.id)
    expect(['past_due', 'unpaid']).toContain(failing.status)
    const failedInvoice = await stripe.invoices.retrieve(failing.latest_invoice as string)
    expect((await post('invoice.payment_failed', failedInvoice)).status).toBe(200)
    const lapsed = await billing(id)
    expect(lapsed).toMatchObject({ billing_state: 'subscribed', locked_at: null })
    expect(lapsed.billing_lapse_at).not.toBeNull()
    expect(await planOf(id)).toBe('custom')

    // 3. The lockout days run out (a short override stands in for the two weeks)
    await admin.from('business_billing').update({ lockout_days: 0 }).eq('business_id', id)
    expect((await tickOf()).locked).toBeGreaterThanOrEqual(1)
    expect((await billing(id)).locked_at).not.toBeNull()

    // 4. Paying unlocks everything at once
    const good = await stripe.paymentMethods.attach('pm_card_visa', { customer: customer.id })
    await stripe.customers.update(customer.id, { invoice_settings: { default_payment_method: good.id } })
    await stripe.invoices.pay(failedInvoice.id as string, { payment_method: good.id })
    expect((await stripe.subscriptions.retrieve(sub.id)).status).toBe('active')
    const afterPay = await stripe.invoices.retrieve(failedInvoice.id as string)
    expect((await post('invoice.paid', afterPay)).status).toBe(200)
    expect(await billing(id)).toMatchObject({ locked_at: null, billing_lapse_at: null, billing_state: 'subscribed' })

    // 5. The operator cancels: the subscription ends, and the lapse clock starts that day
    await stripe.subscriptions.cancel(sub.id)
    expect((await post('customer.subscription.deleted', { id: sub.id, object: 'subscription' })).status).toBe(200)
    const ended = await billing(id)
    expect(ended.billing_lapse_at).not.toBeNull()
    const { data: row } = await admin.from('billing_subscriptions').select('status, ended_at').eq('stripe_subscription_id', sub.id).single()
    expect(row).toMatchObject({ status: 'canceled' })
    expect(row!.ended_at).not.toBeNull()
  }, 300_000)
})
