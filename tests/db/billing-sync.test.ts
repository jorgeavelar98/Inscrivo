import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import Stripe from 'stripe'
import { adminClient } from './local'

/**
 * What a billing event does (billingEventResource, then processStripeEvent → syncSubscription in
 * src/lib/billing/sync.ts) against the local stack, with Stripe's API stubbed: every event is
 * handled by reading the subscription it names from Stripe, never from the event's copy, so a
 * late, repeated or out-of-order event can't put an older state back; a second subscription never
 * replaces the one on file; a subscription that isn't ours (or whose metadata and customer
 * disagree) changes nothing; the other Stripe mode changes nothing. The app's admin client is
 * swapped for the local one (which refuses anything but localhost).
 */
vi.mock('@/lib/supabase/admin', async () => {
  const { adminClient: local } = await import('./local')
  return { createAdminClient: () => local() }
})
vi.mock('@/lib/cache', async (original) => ({ ...(await original<object>()), expireBusiness: () => {} }))

vi.mock('@/lib/payments/stripe', async (original) => ({ ...(await original<object>()), getStripe: () => globalThis.__billingHandle }))

const { processStripeEvent } = await import('@/lib/payments/webhook-events')
const { billingEventResource } = await import('@/lib/payments/events')
const { syncSubscription } = await import('@/lib/billing/sync')
const { runBillingTick } = await import('@/lib/billing/tick')

const admin = adminClient()
const businesses: string[] = []
const DAY = 86_400_000
const sec = (daysAgo: number) => Math.floor((Date.now() - daysAgo * DAY) / 1000)
let platformBefore: { billing_livemode: boolean; lockout_days: number }
let seq = 0
declare global {
  var __billingHandle: unknown
}

/** Stripe's API as the sync uses it: subscriptions as Stripe has them now. */
const subscriptions = new Map<string, Record<string, unknown>>()
const stripeStub = { subscriptions: { retrieve: vi.fn(async (id: string) => {
  const sub = subscriptions.get(id)
  if (!sub) throw new Stripe.errors.StripeInvalidRequestError({ type: 'invalid_request_error', code: 'resource_missing', message: 'No such subscription', statusCode: 404 } as never)
  return sub
}) } }
const handle = { stripe: stripeStub as unknown as Stripe, config: { livemode: false, secretKey: 'sk_test_unused', connectWebhookSecret: null, accountEventsSecret: null, billingWebhookSecret: null } }
globalThis.__billingHandle = handle

async function makeBusiness(): Promise<{ id: string; customer: string }> {
  const id = crypto.randomUUID()
  const { error } = await admin.from('businesses').insert({ id, slug: `bsync-${id.slice(0, 8)}`, name: 'Billing Sync', vertical: 'services', timezone: 'America/Los_Angeles' })
  if (error) throw new Error(error.message)
  businesses.push(id)
  const customer = `cus_${id.slice(0, 10)}`
  await admin.from('billing_customers').insert({ business_id: id, livemode: false, stripe_customer_id: customer })
  return { id, customer }
}

/** A subscription as Stripe has it now. */
function atStripe(id: string, o: { business?: string | null; customer: string; status?: string; createdDaysAgo?: number; plan?: string; livemode?: boolean; endedDaysAgo?: number; meta?: Record<string, string> }) {
  const sub = {
    id, object: 'subscription', livemode: o.livemode ?? false, status: o.status ?? 'active', currency: 'usd', created: sec(o.createdDaysAgo ?? 1), customer: o.customer,
    cancel_at: null, ended_at: o.endedDaysAgo !== undefined ? sec(o.endedDaysAgo) : null,
    metadata: { ...(o.business ? { business_id: o.business } : {}), plan: o.plan ?? 'custom', ...o.meta },
    items: { data: [{ current_period_end: sec(-29), price: { id: 'price_x', unit_amount: 2500, lookup_key: null } }] },
  }
  subscriptions.set(id, sub)
  return sub
}

let eventSeq = 0
/** An event as the billing route hands it on: mapped to the subscription it names, then handled through the inbox. */
function deliver(type: string, object: Record<string, unknown>, eventId = `evt_bsync_${Date.now()}_${++eventSeq}`) {
  const ref = billingEventResource(type, object)
  if (!ref) throw new Error(`unmapped event ${type}`)
  return processStripeEvent(handle, { id: eventId, type, livemode: false, account: null, ref })
}
const subEvent = (id: string, type = 'customer.subscription.updated') => deliver(type, { id, object: 'subscription' })

const billing = async (id: string) => (await admin.from('business_billing').select('*').eq('business_id', id).single()).data!
const planOf = async (id: string) => (await admin.from('businesses').select('plan').eq('id', id).single()).data!.plan
const stored = async (id: string) => (await admin.from('billing_subscriptions').select('stripe_subscription_id, status').eq('business_id', id)).data ?? []
const newSub = () => `sub_bs_${Date.now()}_${++seq}`

beforeAll(async () => {
  const { data } = await admin.from('platform_settings').select('billing_livemode, lockout_days').single()
  platformBefore = data!
})

beforeEach(async () => {
  await admin.from('platform_settings').update({ billing_livemode: false, lockout_days: 14 }).eq('id', true)
  subscriptions.clear()
  vi.clearAllMocks()
})

afterAll(async () => {
  await admin.from('platform_settings').update(platformBefore).eq('id', true)
  if (businesses.length) await admin.from('businesses').delete().in('id', businesses)
  await admin.schema('inscrivo').from('stripe_events').delete().like('id', 'evt_bsync_%')
})

describe('a billing event', () => {
  it('subscribes the business: read from Stripe, stored, its plan applied, the event marked processed', async () => {
    const b = await makeBusiness()
    const sub = newSub()
    atStripe(sub, { business: b.id, customer: b.customer, plan: 'pro' })
    const id = `evt_bsync_first_${Date.now()}`
    const result = await deliver('customer.subscription.created', { id: sub, object: 'subscription' }, id)
    expect(result).toEqual({ status: 'done', outcome: 'subscription_synced' })
    expect(await billing(b.id)).toMatchObject({ billing_state: 'subscribed', locked_at: null, billing_lapse_at: null })
    expect(await planOf(b.id)).toBe('pro')
    expect(await stored(b.id)).toEqual([{ stripe_subscription_id: sub, status: 'active' }])
    const { data: event } = await admin.schema('inscrivo').from('stripe_events').select('processed_at, resource_kind, resource_id, account_id').eq('id', id).single()
    expect(event).toMatchObject({ resource_kind: 'subscription', resource_id: sub, account_id: null })
    expect(event!.processed_at).not.toBeNull()
  })

  it('a checkout and its invoice name the same subscription: the state is whatever Stripe says now', async () => {
    const b = await makeBusiness()
    const sub = newSub()
    atStripe(sub, { business: b.id, customer: b.customer })
    expect(await deliver('checkout.session.completed', { id: 'cs_1', mode: 'subscription', subscription: sub })).toMatchObject({ status: 'done' })
    expect(await deliver('invoice.paid', { id: 'in_1', parent: { subscription_details: { subscription: sub } } })).toMatchObject({ status: 'done' })
    expect(await stored(b.id)).toHaveLength(1)
  })

  it('the same event delivered twice is handled once', async () => {
    const b = await makeBusiness()
    const sub = newSub()
    atStripe(sub, { business: b.id, customer: b.customer })
    const id = `evt_bsync_dup_${Date.now()}`
    expect((await deliver('customer.subscription.updated', { id: sub }, id)).status).toBe('done')
    expect(await deliver('customer.subscription.updated', { id: sub }, id)).toEqual({ status: 'duplicate' })
    expect(stripeStub.subscriptions.retrieve).toHaveBeenCalledTimes(1)
  })

  it('an old event delivered late changes nothing: the subscription is read as it is now', async () => {
    const b = await makeBusiness()
    const sub = newSub()
    // The renewal failed: Stripe says past_due now
    atStripe(sub, { business: b.id, customer: b.customer, status: 'past_due' })
    await deliver('invoice.payment_failed', { id: 'in_2', parent: { subscription_details: { subscription: sub } } })
    expect((await billing(b.id)).billing_lapse_at).not.toBeNull()
    // The event that said "active" arrives after: Stripe still says past_due, so nothing is undone
    await deliver('customer.subscription.created', { id: sub })
    expect(await stored(b.id)).toEqual([{ stripe_subscription_id: sub, status: 'past_due' }])
    expect((await billing(b.id)).billing_lapse_at).not.toBeNull()
  })

  it('a payment that went through clears the lapse and the lock', async () => {
    const b = await makeBusiness()
    const sub = newSub()
    atStripe(sub, { business: b.id, customer: b.customer, status: 'past_due' })
    await deliver('invoice.payment_failed', { id: 'in_3', parent: { subscription_details: { subscription: sub } } })
    await admin.from('billing_subscriptions').update({ lapse_since: new Date(Date.now() - 20 * DAY).toISOString() }).eq('stripe_subscription_id', sub)
    await admin.from('business_billing').update({ billing_lapse_at: new Date(Date.now() - 20 * DAY).toISOString() }).eq('business_id', b.id)
    await runBillingTick(new Date(), { deadline: new Date(Date.now() + 60_000) })
    expect((await billing(b.id)).locked_at).not.toBeNull()
    atStripe(sub, { business: b.id, customer: b.customer, status: 'active' })
    await deliver('invoice.paid', { id: 'in_4', parent: { subscription_details: { subscription: sub } } })
    expect(await billing(b.id)).toMatchObject({ locked_at: null, billing_lapse_at: null, billing_state: 'subscribed' })
  })

  // The review's finding: an offer removed while the owner was paying made every event of the
  // subscription fail on the offer's foreign key, so the business paid and was never subscribed
  it('a payment on an offer removed meanwhile is still recorded: the business is subscribed, the offer forgotten', async () => {
    const b = await makeBusiness()
    const offer = (await admin.from('billing_offers').insert({ business_id: b.id, plan: 'custom', monthly_cents: 2500 }).select('id').single()).data!
    await admin.from('billing_offers').delete().eq('id', offer.id)
    const sub = newSub()
    atStripe(sub, { business: b.id, customer: b.customer, meta: { offer_id: offer.id, offer_version: '1' } })
    expect(await subEvent(sub, 'customer.subscription.created')).toEqual({ status: 'done', outcome: 'subscription_synced' })
    expect(await billing(b.id)).toMatchObject({ billing_state: 'subscribed' })
    expect((await admin.from('billing_subscriptions').select('offer_id, offer_version').eq('stripe_subscription_id', sub).single()).data).toEqual({ offer_id: null, offer_version: 1 })
  })

  it('a second subscription never replaces the one on file', async () => {
    const b = await makeBusiness()
    const first = newSub()
    const second = newSub()
    atStripe(first, { business: b.id, customer: b.customer, createdDaysAgo: 10, plan: 'standard' })
    atStripe(second, { business: b.id, customer: b.customer, createdDaysAgo: 0, plan: 'pro' })
    await subEvent(first)
    await subEvent(second)
    expect(await planOf(b.id)).toBe('standard')
    expect(await stored(b.id)).toHaveLength(2)
    const { data: log } = await admin.from('business_activity').select('action, details').eq('business_id', b.id).eq('action', 'billing.duplicate_subscription')
    expect(log).toHaveLength(1)
    expect(log![0].details).toEqual({ current: first, duplicates: [second] })
    // The first ending hands over to the second
    atStripe(first, { business: b.id, customer: b.customer, createdDaysAgo: 10, plan: 'standard', status: 'canceled', endedDaysAgo: 0 })
    await subEvent(first, 'customer.subscription.deleted')
    expect(await planOf(b.id)).toBe('pro')
    expect((await billing(b.id)).billing_lapse_at).toBeNull()
  })

  it('a subscription of an unknown customer, or none of ours, changes nothing', async () => {
    const b = await makeBusiness()
    const stray = newSub()
    atStripe(stray, { customer: 'cus_unknown_nobody' })
    expect(await subEvent(stray)).toEqual({ status: 'done', outcome: 'subscription_not_ours' })
    // Its metadata names a business, but the business already has another customer
    const hijack = newSub()
    atStripe(hijack, { business: b.id, customer: 'cus_someone_elses' })
    expect(await subEvent(hijack)).toEqual({ status: 'done', outcome: 'subscription_not_ours' })
    // A customer of one business, claiming another business in its metadata
    const other = await makeBusiness()
    const mixed = newSub()
    atStripe(mixed, { business: other.id, customer: b.customer })
    expect(await subEvent(mixed)).toEqual({ status: 'done', outcome: 'subscription_not_ours' })
    for (const id of [b.id, other.id]) {
      expect(await stored(id)).toEqual([])
      expect(await billing(id)).toMatchObject({ billing_state: 'demo' })
    }
  })

  it('a subscription made by hand in Stripe for a business without a customer yet claims its customer', async () => {
    const id = crypto.randomUUID()
    await admin.from('businesses').insert({ id, slug: `bsync-${id.slice(0, 8)}`, name: 'By Hand', vertical: 'services', timezone: 'America/Los_Angeles' })
    businesses.push(id)
    const sub = newSub()
    atStripe(sub, { business: id, customer: `cus_hand_${id.slice(0, 8)}`, plan: 'basic' })
    expect(await subEvent(sub)).toEqual({ status: 'done', outcome: 'subscription_synced' })
    expect((await admin.from('billing_customers').select('stripe_customer_id').eq('business_id', id).single()).data!.stripe_customer_id).toBe(`cus_hand_${id.slice(0, 8)}`)
    expect(await planOf(id)).toBe('basic')
  })

  it('an event of the other Stripe mode’s subscription, or a subscription gone from Stripe, changes nothing', async () => {
    const b = await makeBusiness()
    const live = newSub()
    atStripe(live, { business: b.id, customer: b.customer, livemode: true })
    expect(await subEvent(live)).toEqual({ status: 'done', outcome: 'subscription_other_mode' })
    expect(await subEvent('sub_never_existed')).toEqual({ status: 'done', outcome: 'subscription_gone' })
    expect(await stored(b.id)).toEqual([])
  })

  it('a failed read fails the event, which the tick retries: nothing is lost', async () => {
    const b = await makeBusiness()
    const sub = newSub()
    atStripe(sub, { business: b.id, customer: b.customer })
    stripeStub.subscriptions.retrieve.mockRejectedValueOnce(new Error('Stripe is down'))
    const id = `evt_bsync_retry_${Date.now()}`
    expect((await deliver('customer.subscription.updated', { id: sub }, id)).status).toBe('failed')
    expect(await stored(b.id)).toEqual([])
    // The inbox keeps the event for the replay, with no connected account
    const { data: row } = await admin.schema('inscrivo').from('stripe_events').select('processed_at, attempts, last_error, account_id').eq('id', id).single()
    expect(row).toMatchObject({ processed_at: null, attempts: 1, account_id: null })
    expect(row!.last_error).toContain('Stripe is down')
    // Replayed by id (what the tick does with a due event)
    await admin.schema('inscrivo').from('stripe_events').update({ claimed_at: null }).eq('id', id)
    expect((await processStripeEvent(handle, { id, type: 'customer.subscription.updated', livemode: false, account: null, ref: { kind: 'subscription', id: sub } })).status).toBe('done')
    expect(await stored(b.id)).toHaveLength(1)
  })
})

describe('syncSubscription directly', () => {
  it('keeps the earliest lapse date through repeated overdue reads', async () => {
    const b = await makeBusiness()
    const sub = newSub()
    atStripe(sub, { business: b.id, customer: b.customer })
    await syncSubscription(handle, sub, { onFailure: 'throw' })
    atStripe(sub, { business: b.id, customer: b.customer, status: 'past_due' })
    await syncSubscription(handle, sub, { onFailure: 'throw' })
    const first = (await billing(b.id)).billing_lapse_at
    await new Promise((r) => setTimeout(r, 20))
    atStripe(sub, { business: b.id, customer: b.customer, status: 'unpaid' })
    await syncSubscription(handle, sub, { onFailure: 'throw' })
    expect((await billing(b.id)).billing_lapse_at).toBe(first)
  })
})

describe('the billing tick', () => {
  it('re-reads a subscription no event has touched, pushes it back first, and leaves the others', async () => {
    const b = await makeBusiness()
    const sub = newSub()
    atStripe(sub, { business: b.id, customer: b.customer })
    await syncSubscription(handle, sub, { onFailure: 'throw' })
    // Stripe moved on without an event reaching us (a lost webhook)
    atStripe(sub, { business: b.id, customer: b.customer, status: 'past_due' })
    await admin.from('billing_subscriptions').update({ reconcile_after: new Date(Date.now() - 1000).toISOString() }).eq('stripe_subscription_id', sub)
    const result = await runBillingTick(new Date(), { deadline: new Date(Date.now() + 60_000) })
    expect(result.reconciled.subscription_synced).toBeGreaterThanOrEqual(1)
    expect((await stored(b.id))[0].status).toBe('past_due')
    const { data } = await admin.from('billing_subscriptions').select('reconcile_after').eq('stripe_subscription_id', sub).single()
    expect(new Date(data!.reconcile_after).getTime()).toBeGreaterThan(Date.now() + 60_000)
    // Not due again until then
    stripeStub.subscriptions.retrieve.mockClear()
    await runBillingTick(new Date(), { deadline: new Date(Date.now() + 60_000) })
    expect(stripeStub.subscriptions.retrieve).not.toHaveBeenCalledWith(sub)
  })

  it('a read that fails waits longer next time, and never stops the other subscriptions', async () => {
    const a = await makeBusiness()
    const c = await makeBusiness()
    const failing = newSub()
    const fine = newSub()
    atStripe(failing, { business: a.id, customer: a.customer })
    atStripe(fine, { business: c.id, customer: c.customer })
    await syncSubscription(handle, failing, { onFailure: 'throw' })
    await syncSubscription(handle, fine, { onFailure: 'throw' })
    for (const s of [failing, fine]) await admin.from('billing_subscriptions').update({ reconcile_after: new Date(Date.now() - 1000).toISOString() }).eq('stripe_subscription_id', s)
    stripeStub.subscriptions.retrieve.mockImplementationOnce(async () => {
      throw new Error('Stripe is slow')
    })
    atStripe(fine, { business: c.id, customer: c.customer, status: 'past_due' })
    const result = await runBillingTick(new Date(), { deadline: new Date(Date.now() + 60_000) })
    expect(result.reconciled.error).toBeGreaterThanOrEqual(1)
    const rows = (await admin.from('billing_subscriptions').select('stripe_subscription_id, reconcile_attempts, status').in('stripe_subscription_id', [failing, fine])).data!
    const byId = Object.fromEntries(rows.map((r) => [r.stripe_subscription_id, r]))
    const errors = [failing, fine].filter((s) => byId[s].reconcile_attempts > 0)
    expect(errors).toHaveLength(1)
  })

  it('locks a lapsed business and tells its activity log, then lifts the lock when more days are given', async () => {
    const b = await makeBusiness()
    const sub = newSub()
    atStripe(sub, { business: b.id, customer: b.customer, status: 'past_due' })
    await syncSubscription(handle, sub, { onFailure: 'throw' })
    await admin.from('business_billing').update({ billing_lapse_at: new Date(Date.now() - 15 * DAY).toISOString() }).eq('business_id', b.id)
    const first = await runBillingTick(new Date(), { deadline: new Date(Date.now() + 60_000) })
    expect(first.locked).toBeGreaterThanOrEqual(1)
    expect((await billing(b.id)).locked_at).not.toBeNull()
    expect((await admin.from('business_activity').select('action').eq('business_id', b.id).eq('action', 'billing.locked')).data).toHaveLength(1)
    await admin.from('business_billing').update({ lockout_days: 30 }).eq('business_id', b.id)
    const second = await runBillingTick(new Date(), { deadline: new Date(Date.now() + 60_000) })
    expect(second.unlocked).toBeGreaterThanOrEqual(1)
    expect((await billing(b.id)).locked_at).toBeNull()
  })
})
