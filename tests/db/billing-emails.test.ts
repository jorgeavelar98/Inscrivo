import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import type Stripe from 'stripe'
import { adminClient } from './local'

/**
 * The emails about a business's subscription, through the real sync and the outbox against the
 * local stack (Stripe and the email provider stubbed): who is told what, once however often the
 * event comes, and nothing that stopped being true (a "payment failed" queued, then paid before it
 * went out).
 */
type Sent = { to: string; subject: string; text: string }
const mocks = vi.hoisted(() => ({ send: vi.fn<(email: Sent) => Promise<{ sent: boolean }>>(async () => ({ sent: true })), failQueue: { times: 0 }, failLookup: { times: 0 } }))
// The app's admin client is the local one; a test can make looking an owner up fail, as an auth outage would
vi.mock('@/lib/supabase/admin', async () => {
  const { adminClient: local } = await import('./local')
  return {
    createAdminClient: () => {
      const client = local()
      const real = client.auth.admin.getUserById.bind(client.auth.admin)
      client.auth.admin.getUserById = (async (id: string) => {
        if (mocks.failLookup.times > 0) {
          mocks.failLookup.times--
          return { data: { user: null }, error: new Error('auth is down') }
        }
        return real(id)
      }) as typeof real
      return client
    },
  }
})
vi.mock('@/lib/email/send', () => ({ sendEmail: mocks.send }))
// Lets a test make the announce step fail the way a database hiccup would, so the retry can be watched
vi.mock('@/lib/billing/email-jobs', async (original) => {
  const actual = await original<typeof import('@/lib/billing/email-jobs')>()
  return {
    ...actual,
    sendBillingEmails: async (...args: Parameters<typeof actual.sendBillingEmails>) => {
      if (mocks.failQueue.times > 0) {
        mocks.failQueue.times--
        throw new Error('could not queue')
      }
      return actual.sendBillingEmails(...args)
    },
  }
})
vi.mock('@/lib/cache', async (original) => ({ ...(await original<object>()), expireBusiness: () => {}, cachedRead: <T,>(fn: T) => fn }))

const subscriptions = new Map<string, Record<string, unknown>>()
const handle = {
  stripe: { subscriptions: { retrieve: vi.fn(async (id: string) => subscriptions.get(id)) } } as unknown as Stripe,
  config: { livemode: false, secretKey: 'sk_test_unused', connectWebhookSecret: null, accountEventsSecret: null, billingWebhookSecret: null },
}
vi.mock('@/lib/payments/stripe', async (original) => ({ ...(await original<object>()), getStripe: () => handle }))

const { processStripeEvent } = await import('@/lib/payments/webhook-events')
const { announceDueBilling, runBillingTick } = await import('@/lib/billing/tick')
const { deliverDueEmails } = await import('@/lib/email/outbox')
const { buildBookingEmail } = await import('@/lib/booking/email-jobs')

const admin = adminClient()
const DAY = 86_400_000
const OWNER = 'owner-billing-emails@example.com'
const OPERATOR = 'operator-billing-emails@example.com'
const businesses: string[] = []
let seq = 0
let platformBefore: { billing_livemode: boolean; lockout_days: number }
let operatorsBefore: string | undefined

async function makeBusiness() {
  const id = crypto.randomUUID()
  const { error } = await admin.from('businesses').insert({ id, slug: `bemail-${id.slice(0, 8)}`, name: 'Email Bakery', vertical: 'services', timezone: 'America/Los_Angeles', contact: { email: OWNER, phone: null } })
  if (error) throw new Error(error.message)
  businesses.push(id)
  const customer = `cus_em_${id.slice(0, 10)}`
  await admin.from('billing_customers').insert({ business_id: id, livemode: false, stripe_customer_id: customer })
  return { id, customer }
}

function atStripe(id: string, o: { business: string; customer: string; status?: string; createdDaysAgo?: number; cancelInDays?: number; endedDaysAgo?: number; invoice?: string }) {
  subscriptions.set(id, {
    id, object: 'subscription', livemode: false, status: o.status ?? 'active', currency: 'usd', created: Math.floor((Date.now() - (o.createdDaysAgo ?? 1) * DAY) / 1000), customer: o.customer,
    cancel_at: o.cancelInDays ? Math.floor((Date.now() + o.cancelInDays * DAY) / 1000) : null, ended_at: o.endedDaysAgo !== undefined ? Math.floor((Date.now() - o.endedDaysAgo * DAY) / 1000) : null,
    latest_invoice: o.invoice ?? 'in_1', metadata: { business_id: o.business, plan: 'custom' },
    items: { data: [{ current_period_end: Math.floor((Date.now() + 29 * DAY) / 1000), price: { id: 'price_x', unit_amount: 2500, lookup_key: null } }] },
  })
}

let eventSeq = 0
const deliver = (sub: string) =>
  processStripeEvent(handle, { id: `evt_bemail_${Date.now()}_${++eventSeq}`, type: 'customer.subscription.updated', livemode: false, account: null, ref: { kind: 'subscription', id: sub } })
const newSub = () => `sub_em_${Date.now()}_${++seq}`
const to = (address: string) => mocks.send.mock.calls.map(([e]) => e).filter((e) => e.to === address)

beforeAll(async () => {
  platformBefore = (await admin.from('platform_settings').select('billing_livemode, lockout_days').single()).data!
  operatorsBefore = process.env.OPERATOR_EMAILS
  process.env.OPERATOR_EMAILS = OPERATOR
})
beforeEach(async () => {
  await admin.from('platform_settings').update({ billing_livemode: false, lockout_days: 14 }).eq('id', true)
  subscriptions.clear()
  mocks.send.mockClear()
  mocks.send.mockImplementation(async () => ({ sent: true }))
  mocks.failQueue.times = 0
  mocks.failLookup.times = 0
})
afterAll(async () => {
  await admin.from('platform_settings').update(platformBefore).eq('id', true)
  if (operatorsBefore === undefined) delete process.env.OPERATOR_EMAILS
  else process.env.OPERATOR_EMAILS = operatorsBefore
  if (businesses.length) {
    await admin.from('notification_log').delete().in('business_id', businesses)
    await admin.from('businesses').delete().in('id', businesses)
  }
  await admin.schema('inscrivo').from('stripe_events').delete().like('id', 'evt_bemail_%')
})

describe('billing emails', () => {
  it('tells the operator of a new subscription, and nobody else', async () => {
    const b = await makeBusiness()
    const sub = newSub()
    atStripe(sub, { business: b.id, customer: b.customer })
    await deliver(sub)
    expect(to(OPERATOR).map((e) => e.subject)).toEqual(['[Inscrivo] New subscription: Email Bakery'])
    expect(to(OWNER)).toEqual([])
  })

  it('tells the owner a payment failed, with the days left, and the operator too, once however often it is read', async () => {
    const b = await makeBusiness()
    const sub = newSub()
    atStripe(sub, { business: b.id, customer: b.customer })
    await deliver(sub)
    mocks.send.mockClear()
    atStripe(sub, { business: b.id, customer: b.customer, status: 'past_due', invoice: 'in_fail_1' })
    await deliver(sub)
    await deliver(sub)
    const owner = to(OWNER)
    expect(owner).toHaveLength(1)
    expect(owner[0].subject).toBe('Your subscription payment failed')
    expect(owner[0].text).toContain('14 days')
    expect(to(OPERATOR).map((e) => e.subject)).toEqual(['[Inscrivo] Payment failed: Email Bakery'])
    // A new failed invoice is a new email
    atStripe(sub, { business: b.id, customer: b.customer, status: 'active', invoice: 'in_paid' })
    await deliver(sub)
    atStripe(sub, { business: b.id, customer: b.customer, status: 'past_due', invoice: 'in_fail_2' })
    await deliver(sub)
    expect(to(OWNER)).toHaveLength(2)
  })

  it('tells the owner when the account locks, and when paying opens it again', async () => {
    const b = await makeBusiness()
    const sub = newSub()
    atStripe(sub, { business: b.id, customer: b.customer, status: 'past_due', invoice: 'in_lock' })
    await deliver(sub)
    await admin.from('business_billing').update({ billing_lapse_at: new Date(Date.now() - 15 * DAY).toISOString() }).eq('business_id', b.id)
    mocks.send.mockClear()
    await runBillingTick(new Date(), { deadline: new Date(Date.now() + 60_000) })
    await runBillingTick(new Date(), { deadline: new Date(Date.now() + 60_000) })
    expect(to(OWNER).map((e) => e.subject)).toEqual(['Your account is locked'])
    atStripe(sub, { business: b.id, customer: b.customer, status: 'active', invoice: 'in_paid_lock' })
    mocks.send.mockClear()
    await deliver(sub)
    expect(to(OWNER).map((e) => e.subject)).toEqual(['Payment received: everything is back on'])
  })

  // The review's finding: an operator lifting a lock (comped, back to demo) emailed "Thanks, we
  // received the payment" for money nobody paid
  it('tells the owner a lock the operator lifted is lifted, without thanking anyone for a payment', async () => {
    const { runOperatorBillingAction } = await import('@/lib/billing/operator')
    for (const move of [{ action: 'comp', plan: 'standard' }, { action: 'demo' }] as const) {
      const b = await makeBusiness()
      const sub = newSub()
      atStripe(sub, { business: b.id, customer: b.customer, status: 'past_due', invoice: `in_waive_${move.action}` })
      await deliver(sub)
      await admin.from('business_billing').update({ billing_lapse_at: new Date(Date.now() - 15 * DAY).toISOString() }).eq('business_id', b.id)
      await runBillingTick(new Date(), { deadline: new Date(Date.now() + 60_000) })
      // The operator ends the subscription in Stripe first (nothing is changed under a paying one), then waives
      atStripe(sub, { business: b.id, customer: b.customer, status: 'canceled', endedDaysAgo: 0, invoice: `in_waive_${move.action}` })
      await deliver(sub)
      mocks.send.mockClear()
      expect(await runOperatorBillingAction((await admin.from('businesses').select('slug').eq('id', b.id).single()).data!.slug, move, OPERATOR)).toEqual({ ok: true })
      await runBillingTick(new Date(), { deadline: new Date(Date.now() + 60_000) })
      await runBillingTick(new Date(), { deadline: new Date(Date.now() + 60_000) })
      expect(to(OWNER).map((e) => e.subject)).toEqual(['Bookings are back on'])
    }
  })

  // The review's finding: an owner whose account couldn't be read was left out without a word, and
  // the announce counted as done, so they never heard
  it('retries an email whose owner couldn’t be looked up, and never sends it to the fallback address instead', async () => {
    const { SEED, userIdByEmail } = await import('./local')
    const b = await makeBusiness()
    await admin.from('business_members').insert({ business_id: b.id, user_id: (await userIdByEmail(SEED.ownerEmail))!, role: 'owner', status: 'active' })
    const sub = newSub()
    atStripe(sub, { business: b.id, customer: b.customer, status: 'past_due', invoice: 'in_lookup' })
    mocks.failLookup.times = 1
    expect(await deliver(sub)).toMatchObject({ status: 'failed' })
    expect(mocks.send).not.toHaveBeenCalled()
    await runBillingTick(new Date(), { deadline: new Date(Date.now() + 60_000) })
    expect(to(SEED.ownerEmail).length).toBeGreaterThan(0)
    expect(to(OWNER)).toEqual([])
  })

  it('drops a "payment failed" email that went out of date: paid before it was sent', async () => {
    const b = await makeBusiness()
    const sub = newSub()
    atStripe(sub, { business: b.id, customer: b.customer })
    await deliver(sub)
    mocks.send.mockClear()
    // The email service is down when the payment fails: the email waits
    mocks.send.mockImplementation(async () => ({ sent: false }))
    atStripe(sub, { business: b.id, customer: b.customer, status: 'past_due', invoice: 'in_late' })
    await deliver(sub)
    expect((await admin.from('notification_log').select('sent_at').eq('business_id', b.id).eq('kind', 'billing_lapsing')).data).toEqual([{ sent_at: null }])
    // The owner pays; then the service is back and the tick sends what is due
    atStripe(sub, { business: b.id, customer: b.customer, status: 'active', invoice: 'in_late_paid' })
    await deliver(sub)
    mocks.send.mockClear()
    mocks.send.mockImplementation(async () => ({ sent: true }))
    await admin.from('notification_log').update({ next_attempt_at: new Date(Date.now() - 1000).toISOString() }).eq('business_id', b.id).eq('kind', 'billing_lapsing')
    await deliverDueEmails(buildBookingEmail)
    expect(to(OWNER)).toEqual([])
  })

  // The review's finding: a trial that ended without a card pauses the subscription, which starts
  // the countdown like a failed payment does, and used to warn nobody
  it('warns the owner when a trial ends without a card, with the days left, and tells the operator', async () => {
    const b = await makeBusiness()
    const sub = newSub()
    atStripe(sub, { business: b.id, customer: b.customer, status: 'trialing' })
    await deliver(sub)
    mocks.send.mockClear()
    atStripe(sub, { business: b.id, customer: b.customer, status: 'paused' })
    await deliver(sub)
    await deliver(sub)
    const owner = to(OWNER)
    expect(owner.map((e) => e.subject)).toEqual(['Your trial has ended'])
    expect(owner[0].text).toContain('Add a card within 14 days')
    const operator = to(OPERATOR).map((e) => e.subject)
    expect(operator).toEqual(['[Inscrivo] Trial ended without a card: Email Bakery'])
  })

  it('tells the owner it ended when a failing subscription is canceled, inside the same countdown', async () => {
    const b = await makeBusiness()
    const sub = newSub()
    atStripe(sub, { business: b.id, customer: b.customer, status: 'past_due', invoice: 'in_fail_end' })
    await deliver(sub)
    const lapseAt = (await admin.from('business_billing').select('billing_lapse_at').eq('business_id', b.id).single()).data!.billing_lapse_at
    mocks.send.mockClear()
    atStripe(sub, { business: b.id, customer: b.customer, status: 'canceled', endedDaysAgo: 0, invoice: 'in_fail_end' })
    await deliver(sub)
    // The clock didn't start over: the owner keeps the days they were promised
    expect((await admin.from('business_billing').select('billing_lapse_at').eq('business_id', b.id).single()).data!.billing_lapse_at).toBe(lapseAt)
    expect(to(OWNER).map((e) => e.subject)).toEqual(['Your subscription has ended'])
    expect(to(OPERATOR).map((e) => e.subject)).toEqual(['[Inscrivo] Subscription ended: Email Bakery'])
  })

  it('drops a countdown warning whose reason changed before it went out', async () => {
    const b = await makeBusiness()
    const sub = newSub()
    mocks.send.mockImplementation(async () => ({ sent: false }))
    atStripe(sub, { business: b.id, customer: b.customer, status: 'past_due', invoice: 'in_reason' })
    await deliver(sub)
    atStripe(sub, { business: b.id, customer: b.customer, status: 'canceled', endedDaysAgo: 0, invoice: 'in_reason' })
    await deliver(sub)
    mocks.send.mockClear()
    mocks.send.mockImplementation(async () => ({ sent: true }))
    await admin.from('notification_log').update({ next_attempt_at: new Date(Date.now() - 1000).toISOString() }).eq('business_id', b.id).is('sent_at', null)
    await deliverDueEmails(buildBookingEmail)
    // Only the ended warning: the queued "payment failed" is no longer true
    expect(to(OWNER).map((e) => e.subject)).toEqual(['Your subscription has ended'])
  })

  it('tells the operator of a second subscription', async () => {
    const b = await makeBusiness()
    const first = newSub()
    const second = newSub()
    atStripe(first, { business: b.id, customer: b.customer, createdDaysAgo: 10 })
    atStripe(second, { business: b.id, customer: b.customer, createdDaysAgo: 0 })
    await deliver(first)
    await deliver(second)
    const mail = to(OPERATOR).filter((e) => e.subject.includes('Second subscription'))
    expect(mail).toHaveLength(1)
    expect(mail[0].text).toContain(first)
    expect(mail[0].text).toContain(second)
  })

  it('tells the owner of a subscription that ends on a date, and when it has ended', async () => {
    const b = await makeBusiness()
    const sub = newSub()
    atStripe(sub, { business: b.id, customer: b.customer })
    await deliver(sub)
    mocks.send.mockClear()
    atStripe(sub, { business: b.id, customer: b.customer, cancelInDays: 20 })
    await deliver(sub)
    await deliver(sub)
    expect(to(OWNER).map((e) => e.subject)).toEqual([expect.stringMatching(/^Your subscription ends on /)])
    mocks.send.mockClear()
    atStripe(sub, { business: b.id, customer: b.customer, status: 'canceled', endedDaysAgo: 0 })
    await deliver(sub)
    expect(to(OWNER).map((e) => e.subject)).toEqual(['Your subscription has ended'])
  })
})

/**
 * The announce queue (business_billing.announce_due_at, the triggers in
 * 20261217110000_billing_announce.sql and the tick's step that drains it). What is said comes from
 * the business's state rather than from having watched it change, so a follow-up that was cut
 * short or failed is caught up later instead of lost. These are the two findings the queue exists
 * for, each written so removing the fix fails the test.
 */
describe('the announce queue catches up what a follow-up missed', () => {
  const marked = async (id: string) => (await admin.from('business_billing').select('announce_due_at, announce_attempts').eq('business_id', id).single()).data!
  const actions = async (id: string) => ((await admin.from('business_activity').select('action').eq('business_id', id)).data ?? []).map((a) => a.action)

  it('queues every email on the event’s retry, though the state no longer looks new', async () => {
    const b = await makeBusiness()
    const sub = newSub()
    atStripe(sub, { business: b.id, customer: b.customer })
    // The first delivery stores the subscription, then fails before queueing anything
    mocks.failQueue.times = 1
    await deliver(sub)
    expect(to(OPERATOR)).toEqual([])
    // Stripe retries. record_subscription now stores the same state it already has, so nothing
    // about this delivery "looks new" — the email is owed all the same.
    await deliver(sub)
    expect(to(OPERATOR).map((e) => e.subject)).toEqual(['[Inscrivo] New subscription: Email Bakery'])
  })

  // The review's finding: rows claimed and then skipped at the deadline had an attempt counted for
  // a try that never happened, so a business could be given up on without being tried
  it('claims nothing it won’t work on: a run out of time leaves the rows due, their attempts untouched', async () => {
    const b = await makeBusiness()
    const past = new Date(Date.now() - 60_000).toISOString()
    await admin.from('business_billing').update({ announce_due_at: past, announce_attempts: 0 }).eq('business_id', b.id)
    await announceDueBilling(new Date(), new Date(Date.now() - 1))
    expect(await marked(b.id)).toEqual({ announce_due_at: expect.any(String), announce_attempts: 0 })
    expect(new Date((await marked(b.id)).announce_due_at!).getTime()).toBeLessThanOrEqual(Date.now())
    // With time, it is claimed, tried once and done
    await announceDueBilling(new Date(), new Date(Date.now() + 60_000))
    expect(await marked(b.id)).toEqual({ announce_due_at: null, announce_attempts: 0 })
  })

  it('says it from the tick even when the event never succeeds', async () => {
    const b = await makeBusiness()
    const sub = newSub()
    atStripe(sub, { business: b.id, customer: b.customer })
    mocks.failQueue.times = 1
    await deliver(sub)
    expect(to(OPERATOR)).toEqual([])
    // The row the trigger marked is the record of what is owed; no event has to come back for it
    expect((await marked(b.id)).announce_due_at).not.toBeNull()
    await runBillingTick()
    expect(to(OPERATOR).map((e) => e.subject)).toEqual(['[Inscrivo] New subscription: Email Bakery'])
    // Said once: a second run finds the row clear and the outbox already holding the email
    mocks.send.mockClear()
    await runBillingTick()
    expect(to(OPERATOR)).toEqual([])
    expect((await marked(b.id)).announce_due_at).toBeNull()
  })

  it('pushes a business it could not announce back with backoff, and keeps its place in line', async () => {
    const b = await makeBusiness()
    const sub = newSub()
    atStripe(sub, { business: b.id, customer: b.customer })
    mocks.failQueue.times = 2
    await deliver(sub)
    await runBillingTick()
    const after = await marked(b.id)
    expect(after.announce_attempts).toBeGreaterThan(0)
    // Still due, just later: the next run picks it up rather than losing it
    expect(new Date(after.announce_due_at!).getTime()).toBeGreaterThan(Date.now())
    await admin.from('business_billing').update({ announce_due_at: new Date().toISOString() }).eq('business_id', b.id)
    await runBillingTick()
    expect(to(OPERATOR).map((e) => e.subject)).toEqual(['[Inscrivo] New subscription: Email Bakery'])
  })

  it('leaves every business the run could not reach due, so none is left locked in silence', async () => {
    const made = await Promise.all([makeBusiness(), makeBusiness(), makeBusiness()])
    for (const b of made) {
      const sub = newSub()
      atStripe(sub, { business: b.id, customer: b.customer, status: 'past_due', createdDaysAgo: 30 })
      await admin.from('billing_subscriptions').insert({
        business_id: b.id, livemode: false, stripe_customer_id: b.customer, stripe_subscription_id: sub, status: 'past_due', plan: 'custom',
        stripe_created_at: new Date(Date.now() - 30 * DAY).toISOString(), lapse_since: new Date(Date.now() - 20 * DAY).toISOString(),
        stripe_synced_at: new Date().toISOString(), latest_invoice_id: 'in_late',
      })
      await admin.from('business_billing').update({ billing_state: 'subscribed', billing_lapse_at: new Date(Date.now() - 20 * DAY).toISOString() }).eq('business_id', b.id)
    }
    mocks.send.mockClear()
    // A run with no time left: the locks are committed, but nothing is announced
    const cut = await runBillingTick(new Date(), { deadline: new Date(Date.now() - 1) })
    expect(cut.locked).toBeGreaterThanOrEqual(made.length)
    expect(cut.announced.announced ?? 0).toBe(0)
    for (const b of made) {
      expect((await admin.from('business_billing').select('locked_at').eq('business_id', b.id).single()).data!.locked_at).not.toBeNull()
      expect((await marked(b.id)).announce_due_at).not.toBeNull()
      // The lock itself was logged where it was made, so the log can't be lost with the follow-up
      expect(await actions(b.id)).toContain('billing.locked')
    }
    expect(to(OWNER)).toEqual([])
    // The next run, with time, tells every one of them
    await admin.from('business_billing').update({ announce_due_at: new Date().toISOString() }).in('business_id', made.map((b) => b.id))
    await runBillingTick()
    expect(to(OWNER).map((e) => e.subject)).toEqual(made.map(() => 'Your account is locked'))
  })

  it('logs a transition once, however often the event is retried', async () => {
    const b = await makeBusiness()
    const sub = newSub()
    atStripe(sub, { business: b.id, customer: b.customer })
    await deliver(sub)
    await deliver(sub)
    await deliver(sub)
    expect((await actions(b.id)).filter((a) => a === 'billing.subscribed')).toHaveLength(1)
  })
})
