import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import type Stripe from 'stripe'
import { SEED, adminClient } from './local'
import type { Json } from '@/lib/db/types'

/**
 * What a Connect payment event does (paymentEventResource, then syncStripeResource in
 * src/lib/payments/sync.ts) against the local stack, with Stripe's API stubbed: every event is
 * handled by reading the object it names from Stripe, never from the event's copy, so a late or
 * repeated event can't put an older state back. Checkout sessions are applied, refunds made here
 * or in the business's Stripe dashboard are recorded once, disputes are recorded and announced
 * once, and events for other accounts or other businesses' payments change nothing. The app's
 * admin client is swapped for the local one (which refuses anything but localhost). Uses dates
 * in 2032 and cleans up.
 */
const mocks = vi.hoisted(() => ({ notify: vi.fn(async () => {}), refunded: vi.fn(async () => {}), disputed: vi.fn(async () => {}), paidLater: vi.fn(async () => {}) }))
vi.mock('@/lib/supabase/admin', async () => {
  const { adminClient: local } = await import('./local')
  return { createAdminClient: () => local() }
})
vi.mock('@/lib/booking/notify', () => ({ notifyBookingPlaced: mocks.notify }))
vi.mock('@/lib/payments/notify', () => ({ notifyRefundSucceeded: mocks.refunded, notifyDisputeOpened: mocks.disputed, notifyDepositPaidLater: mocks.paidLater }))

const { syncStripeResource } = await import('@/lib/payments/sync')
const { paymentEventResource } = await import('@/lib/payments/events')

const admin = adminClient()
const ACCOUNT = 'acct_test_webhook'
const created: string[] = []
let staffId = ''
let customerId = ''
let saved: Record<string, unknown>[] = []
let seq = 0

/** Stripe's API as the sync uses it: sessions, refunds and disputes as Stripe has them now. */
const sessions = new Map<string, Partial<Stripe.Checkout.Session>>()
const refundsByCharge = new Map<string, Partial<Stripe.Refund>[]>()
const refunds = new Map<string, Partial<Stripe.Refund>>()
const disputes = new Map<string, Partial<Stripe.Dispute>>()
const stripe = {
  checkout: { sessions: { retrieve: vi.fn(async (id: string) => sessions.get(id)) } },
  paymentIntents: { retrieve: vi.fn(async (id: string) => ({ id, latest_charge: `ch_${id}`, application_fee_amount: null })) },
  refunds: {
    list: vi.fn(async ({ charge }: { charge: string }) => ({ data: refundsByCharge.get(charge) ?? [] })),
    retrieve: vi.fn(async (id: string) => refunds.get(id)),
    create: vi.fn(),
  },
  disputes: { retrieve: vi.fn(async (id: string) => disputes.get(id)) },
}
const handle = { stripe: stripe as unknown as Stripe, config: { livemode: false, secretKey: 'sk_test_unused', connectWebhookSecret: null, accountEventsSecret: null, billingWebhookSecret: null } }

/** An event as the webhook route hands it on: mapped to the object it names, then synced. */
function deliver(type: string, object: Record<string, unknown>, account: string = ACCOUNT) {
  const ref = paymentEventResource(type, object)
  if (!ref) throw new Error(`unmapped event ${type}`)
  return syncStripeResource(handle, { ref, account })
}

/** A refund or dispute as Stripe has it now (what the sync reads). */
function atStripe<T extends { id?: string }>(map: Map<string, T>, object: T): T {
  map.set(object.id!, object)
  return object
}

/** A held appointment with an open Checkout session, as startDepositCheckout leaves it. */
async function held(startIso: string, cents = 2000) {
  const start = new Date(startIso)
  const { data: id, error } = await admin.rpc('create_booking', {
    p: {
      business_id: SEED.businessId,
      reference: `W${Math.random().toString(36).slice(2, 8).toUpperCase()}`,
      type: 'appointment',
      status: 'awaiting_payment',
      customer_id: customerId,
      staff_id: staffId,
      starts_at: start.toISOString(),
      ends_at: new Date(start.getTime() + 3_600_000).toISOString(),
      local_date: startIso.slice(0, 10),
      hold_expires_at: new Date(Date.now() + 33 * 60_000).toISOString(),
      payment_snapshot: { method: 'card', depositCents: cents, depositStatus: 'awaiting', paidCents: 0, statusAfterPayment: 'confirmed' },
      audit: [],
    } as unknown as Json,
  })
  if (error) throw new Error(error.message)
  created.push(id as string)
  const session = `cs_test_webhook_${Date.now()}_${++seq}`
  const { error: payError } = await admin.from('payments').insert({
    business_id: SEED.businessId, booking_id: id as string, provider: 'stripe', method: 'card', kind: 'deposit',
    amount_cents: cents, status: 'pending', livemode: false, stripe_account_id: ACCOUNT, stripe_checkout_session_id: session,
  })
  if (payError) throw new Error(payError.message)
  sessions.set(session, {
    id: session, object: 'checkout.session', livemode: false, status: 'open', payment_status: 'unpaid',
    amount_total: cents, currency: 'usd', payment_intent: null, success_url: null,
    metadata: { booking_id: id as string, business_id: SEED.businessId },
  })
  return { id: id as string, session, cents }
}

function pay(session: string) {
  const s = sessions.get(session)!
  Object.assign(s, { status: 'complete', payment_status: 'paid', payment_intent: `pi_${session}` })
  return s
}

async function bookingStatus(id: string) {
  const { data } = await admin.from('bookings').select('status').eq('id', id).single()
  return data!.status
}

async function deposit(session: string) {
  const { data } = await admin.from('payments').select('*').eq('stripe_checkout_session_id', session).single()
  return data!
}

async function refundRows(depositId: string) {
  const { data } = await admin.from('payments').select('*').eq('refund_of', depositId).order('created_at')
  return data ?? []
}

beforeAll(async () => {
  const { data: staff } = await admin.from('staff').select('id').eq('business_id', SEED.businessId).order('sort').limit(1).single()
  staffId = staff!.id
  const { data: c, error } = await admin.from('customers').insert({ business_id: SEED.businessId, name: 'webhook.test', email: `webhook.test.${Date.now()}@example.com` }).select('id').single()
  if (error) throw error
  customerId = c.id
  // A Stripe account connected locally by hand (test mode) is put back afterwards
  const { data } = await admin.from('stripe_accounts').select('*').eq('business_id', SEED.businessId).eq('livemode', false)
  saved = data ?? []
  await admin.from('stripe_accounts').delete().eq('business_id', SEED.businessId).eq('livemode', false)
  await admin.from('stripe_accounts').insert({ business_id: SEED.businessId, livemode: false, account_id: ACCOUNT, charges_enabled: true })
})

afterAll(async () => {
  if (created.length) await admin.from('bookings').delete().in('id', created)
  await admin.from('customers').delete().eq('id', customerId)
  await admin.from('business_activity').delete().eq('business_id', SEED.businessId).like('action', 'payments.dispute%')
  await admin.from('stripe_accounts').delete().eq('account_id', ACCOUNT)
  if (saved.length) await admin.from('stripe_accounts').insert(saved as never)
})

describe('Connect webhook: checkout', () => {
  it('records a paid session from the event, reading the session back from Stripe', async () => {
    const { id, session } = await held('2032-03-01T17:00:00Z')
    pay(session)
    // The event's snapshot says nothing useful; the handler reads the session itself
    expect(await deliver('checkout.session.completed', { id: session, object: 'checkout.session', payment_status: 'paid' })).toBe('paid')
    expect(await bookingStatus(id)).toBe('confirmed')
    expect(await deposit(session)).toMatchObject({ status: 'succeeded', stripe_payment_intent_id: `pi_${session}`, stripe_charge_id: `ch_pi_${session}` })
    expect(mocks.notify).toHaveBeenCalledWith(expect.objectContaining({ bookingId: id, businessId: SEED.businessId }))
    // A redelivered or later event applies nothing twice, but queues the emails again (each is
    // queued once), so a delivery that failed after the payment was recorded still queues them
    mocks.notify.mockClear()
    const audit = async () => ((await admin.from('bookings').select('audit').eq('id', id).single()).data!.audit as unknown[]).length
    const entries = await audit()
    expect(await deliver('checkout.session.completed', { id: session, object: 'checkout.session', payment_status: 'paid' })).toBe('paid')
    expect(await audit()).toBe(entries)
    expect(mocks.notify).toHaveBeenCalledTimes(1)
    expect(mocks.notify).toHaveBeenCalledWith(expect.objectContaining({ bookingId: id }))
  })

  it('tells both sides about a deposit paid later on every status the payment is taken on (ready included)', async () => {
    for (const [i, status] of (['pending', 'confirmed', 'ready'] as const).entries()) {
      const { id, session } = await held(`2032-03-23T${17 + i}:00:00Z`)
      // Placed without paying (a manual pick), then paid by card from the booking's page
      await admin.from('bookings').update({ status, hold_expires_at: null }).eq('id', id)
      mocks.notify.mockClear()
      mocks.paidLater.mockClear()
      pay(session)
      expect(await deliver('checkout.session.completed', { id: session, object: 'checkout.session', payment_status: 'paid' })).toBe('paid')
      expect(mocks.paidLater, status).toHaveBeenCalledWith(expect.objectContaining({ bookingId: id, amountCents: 2000 }))
      expect(mocks.notify, status).not.toHaveBeenCalled()
    }
  })

  it('retries the emails on the next delivery when they fail after the payment is recorded', async () => {
    const { id, session } = await held('2032-03-09T17:00:00Z')
    pay(session)
    mocks.notify.mockRejectedValueOnce(new Error('database timeout'))
    await expect(deliver('checkout.session.completed', { id: session, object: 'checkout.session', payment_status: 'paid' })).rejects.toThrow('database timeout')
    expect(await bookingStatus(id)).toBe('confirmed')
    mocks.notify.mockClear()
    expect(await deliver('checkout.session.completed', { id: session, object: 'checkout.session', payment_status: 'paid' })).toBe('paid')
    expect(mocks.notify).toHaveBeenCalledWith(expect.objectContaining({ bookingId: id }))
  })

  it('ends the hold when the session expires', async () => {
    const { id, session } = await held('2032-03-01T19:00:00Z')
    sessions.get(session)!.status = 'expired'
    expect(await deliver('checkout.session.expired', { id: session, object: 'checkout.session' })).toBe('closed')
    expect(await bookingStatus(id)).toBe('expired')
    expect((await deposit(session)).status).toBe('canceled')
  })

  it('fails the payment and ends the hold when a delayed payment fails', async () => {
    const { id, session } = await held('2032-03-01T21:00:00Z')
    // Stripe returns the intent to requires_payment_method when the payment fails
    Object.assign(sessions.get(session)!, { status: 'complete', payment_status: 'unpaid', payment_intent: { id: `pi_${session}`, status: 'requires_payment_method' } })
    expect(await deliver('checkout.session.async_payment_failed', { id: session, object: 'checkout.session' })).toBe('failed')
    expect(await bookingStatus(id)).toBe('expired')
    expect(await deposit(session)).toMatchObject({ status: 'failed', unapplied_reason: 'payment_failed' })
  })

  it('changes nothing for an unknown account or a session made for another business', async () => {
    const { id, session } = await held('2032-03-02T17:00:00Z')
    pay(session)
    expect(await deliver('checkout.session.completed', { id: session, object: 'checkout.session' }, 'acct_test_someone_else')).toBe('unknown_account')
    sessions.get(session)!.metadata = { booking_id: id, business_id: '44444444-4444-4444-8444-444444444444' }
    expect(await deliver('checkout.session.completed', { id: session, object: 'checkout.session' })).toBe('ignored')
    expect(await bookingStatus(id)).toBe('awaiting_payment')
  })
})

describe('Connect webhook: refunds and disputes', () => {
  async function paidDeposit(startIso: string, cents = 2000) {
    const { id, session } = await held(startIso, cents)
    pay(session)
    await deliver('checkout.session.completed', { id: session, object: 'checkout.session' })
    return { id, session, dep: await deposit(session) }
  }

  it('records a refund made in the business\'s Stripe dashboard', async () => {
    const { session, dep } = await paidDeposit('2032-03-03T17:00:00Z')
    const charge = `ch_pi_${session}`
    refundsByCharge.set(charge, [atStripe(refunds, { id: `re_dash_${session}`, object: 'refund', amount: 500, status: 'succeeded', payment_intent: `pi_${session}`, metadata: {} })])
    expect(await deliver('charge.refunded', { id: charge, object: 'charge' })).toBe('refund_settled')
    // The same refund again (charge.refund.updated) adds nothing
    expect(await deliver('charge.refund.updated', refundsByCharge.get(charge)![0])).toBe('refund_settled')
    const rows = await refundRows(dep.id)
    expect(rows).toHaveLength(1)
    expect(rows[0]).toMatchObject({ amount_cents: 500, status: 'succeeded', actor: 'stripe', stripe_refund_id: `re_dash_${session}` })
    expect((await deposit(session))).toMatchObject({ refunded_cents: 500, status: 'succeeded' })
    // Each report asks for the customer's email (one that failed is retried with the event), and
    // its failure fails the event; the email itself goes out once (payment-emails.test.ts)
    expect(mocks.refunded.mock.calls.filter((c) => (c as unknown[])[0] === rows[0].id)).toEqual([[rows[0].id, 'throw'], [rows[0].id, 'throw']])
  })

  it('updates our own refund row when Stripe reports it before we do', async () => {
    const { session, dep } = await paidDeposit('2032-03-03T19:00:00Z')
    const { data: rowId, error } = await admin.rpc('reserve_refund', { p_payment_id: dep.id, p_amount: 2000, p_actor: 'owner' })
    if (error) throw error
    const refund = atStripe(refunds, { id: `re_ours_${session}`, object: 'refund', amount: 2000, status: 'succeeded', payment_intent: `pi_${session}`, metadata: { refund_row_id: String(rowId) } })
    // The event's copy still says pending; what Stripe says now is what counts
    expect(await deliver('charge.refund.updated', { ...refund, status: 'pending' })).toBe('refund_settled')
    const rows = await refundRows(dep.id)
    expect(rows).toHaveLength(1)
    expect(rows[0]).toMatchObject({ id: rowId, status: 'succeeded', stripe_refund_id: `re_ours_${session}` })
    expect(await deposit(session)).toMatchObject({ refunded_cents: 2000, status: 'refunded' })
  })

  it('ignores a refund row id that belongs to another payment', async () => {
    const a = await paidDeposit('2032-03-04T17:00:00Z')
    const b = await paidDeposit('2032-03-04T19:00:00Z')
    const { data: rowOfA } = await admin.rpc('reserve_refund', { p_payment_id: a.dep.id, p_amount: 300, p_actor: 'owner' })
    // A refund on B whose metadata names A's row: recorded on B as its own refund, A untouched
    const refund = atStripe(refunds, { id: `re_cross_${b.session}`, object: 'refund', amount: 700, status: 'succeeded', payment_intent: `pi_${b.session}`, metadata: { refund_row_id: String(rowOfA) } })
    expect(await deliver('charge.refund.updated', refund)).toBe('refund_settled')
    expect(await refundRows(b.dep.id)).toEqual([expect.objectContaining({ amount_cents: 700, stripe_refund_id: refund.id })])
    expect(await refundRows(a.dep.id)).toEqual([expect.objectContaining({ id: rowOfA, status: 'pending', stripe_refund_id: null })])
  })

  it('records disputes on the deposit, and logs and emails each change once', async () => {
    const { session, dep } = await paidDeposit('2032-03-05T17:00:00Z')
    const dispute = atStripe(disputes, { id: `du_${session}`, object: 'dispute', amount: 2000, currency: 'usd', status: 'needs_response', reason: 'fraudulent', payment_intent: `pi_${session}`, evidence_details: { due_by: 1963094399 } as Stripe.Dispute.EvidenceDetails })
    expect(await deliver('charge.dispute.created', dispute)).toBe('dispute_recorded')
    expect(mocks.disputed).toHaveBeenCalledWith({ businessId: SEED.businessId, bookingId: dep.booking_id, disputeId: dispute.id, amountCents: 2000, dueBy: '2032-03-16T23:59:59.000Z', onFailure: 'throw' })
    expect((await deposit(session)).dispute_status).toBe('needs_response')
    // Stripe delivers created twice (or the tick replays it): nothing is logged again, and the
    // owner's alert is asked for again while the dispute is open (sent once: payment-emails.test.ts)
    expect(await deliver('charge.dispute.created', dispute)).toBe('dispute_recorded')
    const log = async (action: string) => {
      const { data } = await admin.from('business_activity').select('via, details').eq('business_id', SEED.businessId).eq('action', action)
      return (data ?? []).filter((e) => (e.details as { booking_id?: string }).booking_id === dep.booking_id)
    }
    expect(await log('payments.dispute_opened')).toEqual([expect.objectContaining({ via: 'system' })])

    dispute.status = 'won'
    expect(await deliver('charge.dispute.closed', dispute)).toBe('dispute_recorded')
    expect((await deposit(session)).dispute_status).toBe('won')
    // A late dispute.updated whose copy says under_review: Stripe says won, so it stays won
    expect(await deliver('charge.dispute.updated', { ...dispute, status: 'under_review' })).toBe('dispute_recorded')
    expect((await deposit(session)).dispute_status).toBe('won')
    expect(await log('payments.dispute_closed')).toHaveLength(1)
    // Only an open dispute emails the owner: the closed one asks for nothing
    expect(mocks.disputed).toHaveBeenCalledTimes(2)
  })

  it('ignores refunds and disputes for payments it does not know', async () => {
    const refund = atStripe(refunds, { id: 're_unknown', object: 'refund', amount: 100, status: 'succeeded', payment_intent: 'pi_unknown', metadata: {} })
    expect(await deliver('charge.refund.updated', refund)).toBe('unknown_payment')
    const dispute = atStripe(disputes, { id: 'du_unknown', object: 'dispute', amount: 100, currency: 'usd', payment_intent: 'pi_unknown', status: 'needs_response' })
    expect(await deliver('charge.dispute.created', dispute)).toBe('unknown_payment')
  })
})
