import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import type Stripe from 'stripe'
import { SEED, adminClient, cardDeposits, changeBookingSettings } from './local'
import type { Json } from '@/lib/db/types'

/**
 * The scheduled tick's payment work (src/lib/payments/tick.ts) against the local stack, with
 * Stripe's API stubbed: expired holds end, a paid session the webhook never delivered is applied,
 * an open session whose hold ended is expired at Stripe before it can be paid, a pay-later session
 * is left alone, and Stripe events whose handling failed are handled again when due (oldest
 * first, with backoff, given up on after too many attempts), by syncing the object each one
 * names. Running it twice changes nothing more. Uses dates in 2032 and cleans up.
 */
const mocks = vi.hoisted(() => ({ placed: vi.fn(async () => {}), expire: vi.fn() }))
vi.mock('@/lib/supabase/admin', async () => {
  const { adminClient: local } = await import('./local')
  return { createAdminClient: () => local() }
})
vi.mock('@/lib/booking/notify', () => ({ notifyBookingPlaced: mocks.placed }))
vi.mock('@/lib/payments/notify', () => ({ notifyRefundSucceeded: vi.fn(), notifyDisputeOpened: vi.fn(), notifyDepositPaidLater: vi.fn() }))
vi.mock('@/lib/cache', async (original) => ({ ...(await original<object>()), expireBusiness: mocks.expire }))

const ACCOUNT = 'acct_test_tick'
const sessions = new Map<string, Partial<Stripe.Checkout.Session>>()
const accounts = new Map<string, Record<string, unknown>>()
const stripe = {
  checkout: {
    sessions: {
      retrieve: vi.fn(async (id: string) => sessions.get(id)),
      // Each test says what Stripe answers; the calls keep (params, { idempotencyKey })
      create: vi.fn(async (...args: unknown[]): Promise<unknown> => {
        throw new Error(`no session expected (${args.length} args)`)
      }),
      expire: vi.fn(async (id: string) => {
        const s = sessions.get(id)!
        if (s.status !== 'open') throw new Error('not open')
        s.status = 'expired'
        return s
      }),
    },
  },
  paymentIntents: { retrieve: vi.fn(async (id: string) => ({ id, latest_charge: `ch_${id}`, application_fee_amount: null })) },
  refunds: {
    list: vi.fn(async () => ({ data: [] })),
    create: vi.fn(),
    // Refunds named re_broken_* can't be read (an account Stripe won't answer for, say)
    retrieve: vi.fn(async (id: string): Promise<unknown> => {
      throw new Error(`no such refund: ${id}`)
    }),
  },
  v2: { core: { accounts: { retrieve: vi.fn(async (id: string) => accounts.get(id)) } } },
}
const handle = { stripe: stripe as unknown as Stripe, config: { livemode: false, secretKey: 'sk_test_unused', connectWebhookSecret: null, accountEventsSecret: null, billingWebhookSecret: null } }
vi.mock('@/lib/payments/stripe', async (original) => ({ ...(await original<object>()), getStripe: () => handle }))

const { runPaymentTick } = await import('@/lib/payments/tick')
const { cancelHeldBooking, markSessionsDue, settleSessions, startDepositCheckout, syncBookingSession } = await import('@/lib/payments/checkout')
const { generateToken, hashToken } = await import('@/lib/tokens')
const BUSINESS = { id: SEED.businessId, slug: 'test-nails' }
const { firstReconcileAt } = await import('@/lib/payments/reconcile')

const admin = adminClient()
const created: string[] = []
const eventIds: string[] = []
let staffId = ''
let customerId = ''
let saved: Record<string, unknown>[] = []
let restoreSettings = async () => {}
let seq = 0
const minutesAgo = (n: number) => new Date(Date.now() - n * 60_000).toISOString()

/** A booking with a card session; `minutesOld` backdates the payment row past the tick's grace. */
async function withSession(startIso: string, opts: { status?: 'awaiting_payment' | 'confirmed'; holdEnded?: boolean; minutesOld?: number; token?: string; noSession?: boolean } = {}) {
  const status = opts.status ?? 'awaiting_payment'
  const start = new Date(startIso)
  const { data: id, error } = await admin.rpc('create_booking', {
    p: {
      business_id: SEED.businessId,
      reference: `T${Math.random().toString(36).slice(2, 8).toUpperCase()}`,
      type: 'appointment',
      status,
      customer_id: customerId,
      staff_id: staffId,
      starts_at: start.toISOString(),
      ends_at: new Date(start.getTime() + 3_600_000).toISOString(),
      local_date: startIso.slice(0, 10),
      // A day back when ended: Docker's clock can lag the host's
      ...(status === 'awaiting_payment' ? { hold_expires_at: opts.holdEnded ? minutesAgo(24 * 60) : new Date(Date.now() + 33 * 60_000).toISOString() } : {}),
      payment_snapshot: { method: 'card', depositCents: 2000, depositStatus: 'awaiting', paidCents: 0, statusAfterPayment: 'confirmed' },
      ...(opts.token ? { manage_token_hash: hashToken(opts.token) } : {}),
      audit: [],
    } as unknown as Json,
  })
  if (error) throw new Error(error.message)
  created.push(id as string)
  if (opts.noSession) return { id: id as string, session: '' }
  const session = `cs_test_tick_${Date.now()}_${++seq}`
  const { error: payError } = await admin.from('payments').insert({
    business_id: SEED.businessId, booking_id: id as string, provider: 'stripe', method: 'card', kind: 'deposit',
    amount_cents: 2000, status: 'pending', livemode: false, stripe_account_id: ACCOUNT, stripe_checkout_session_id: session,
    created_at: minutesAgo(opts.minutesOld ?? 20),
    // Due for the tick's first read SESSION_GRACE_MIN after the session started
    reconcile_after: firstReconcileAt({ purpose: status === 'awaiting_payment' ? 'hold' : 'later', sessionExpiresAt: new Date(minutesAgo((opts.minutesOld ?? 20) - 60)), now: new Date(minutesAgo(opts.minutesOld ?? 20)) }).toISOString(),
  })
  if (payError) throw new Error(payError.message)
  sessions.set(session, {
    id: session, object: 'checkout.session', livemode: false, status: 'open', payment_status: 'unpaid',
    amount_total: 2000, currency: 'usd', payment_intent: null, success_url: null,
    metadata: { booking_id: id as string, business_id: SEED.businessId },
  })
  return { id: id as string, session }
}

/** A session as Stripe would now return it */
function atStripe(session: Partial<Stripe.Checkout.Session>) {
  sessions.set(session.id!, session)
  return session
}

function pay(session: string) {
  Object.assign(sessions.get(session)!, { status: 'complete', payment_status: 'paid', payment_intent: `pi_${session}` })
}

async function state(id: string, session: string) {
  const { data: b } = await admin.from('bookings').select('status').eq('id', id).single()
  const { data: p } = await admin.from('payments').select('status').eq('stripe_checkout_session_id', session).single()
  return `${b!.status}/${p!.status}`
}

beforeAll(async () => {
  const { data: staff } = await admin.from('staff').select('id').eq('business_id', SEED.businessId).order('sort').limit(1).single()
  staffId = staff!.id
  const { data: c, error } = await admin.from('customers').insert({ business_id: SEED.businessId, name: 'tick.test', email: `tick.test.${Date.now()}@example.com` }).select('id').single()
  if (error) throw error
  customerId = c.id
  // A Stripe account connected locally by hand (test mode) is put back afterwards
  const { data } = await admin.from('stripe_accounts').select('*').eq('business_id', SEED.businessId).eq('livemode', false)
  saved = data ?? []
  await admin.from('stripe_accounts').delete().eq('business_id', SEED.businessId).eq('livemode', false)
  await admin.from('stripe_accounts').insert({ business_id: SEED.businessId, livemode: false, account_id: ACCOUNT, charges_enabled: true })
  // A business with pay-later card sessions takes card deposits
  restoreSettings = await changeBookingSettings(SEED.businessId, cardDeposits(true))
})

afterAll(async () => {
  await restoreSettings()
  if (created.length) await admin.from('bookings').delete().in('id', created)
  await admin.from('customers').delete().eq('id', customerId)
  await admin.schema('inscrivo').from('stripe_events').delete().in('id', eventIds)
  await admin.from('stripe_accounts').delete().eq('account_id', ACCOUNT)
  if (saved.length) await admin.from('stripe_accounts').insert(saved as never)
})

describe('payment tick', () => {
  it('catches up on sessions and holds, and a second run changes nothing', async () => {
    // Paid at Stripe, but the webhook never arrived
    const missed = await withSession('2032-05-03T17:00:00Z')
    pay(missed.session)
    // The hold ended while the Stripe page was still open
    const abandoned = await withSession('2032-05-03T19:00:00Z', { holdEnded: true })
    // Paid after the hold ended, and the slot is still free: the booking comes back
    const late = await withSession('2032-05-04T17:00:00Z', { holdEnded: true })
    pay(late.session)
    // A deposit to pay later: no hold, the session stays open
    const later = await withSession('2032-05-04T19:00:00Z', { status: 'confirmed' })
    // Too recent to touch: the customer may still be on Stripe's page
    const fresh = await withSession('2032-05-05T17:00:00Z', { minutesOld: 1 })
    pay(fresh.session)

    const first = await runPaymentTick()
    expect(first.stripe).toBe(true)
    expect(first.holdsExpired).toBeGreaterThanOrEqual(2)
    expect(await state(missed.id, missed.session)).toBe('confirmed/succeeded')
    expect(await state(abandoned.id, abandoned.session)).toBe('expired/canceled')
    expect(stripe.checkout.sessions.expire).toHaveBeenCalledWith(abandoned.session, {}, { stripeAccount: ACCOUNT })
    expect(await state(late.id, late.session)).toBe('confirmed/succeeded')
    expect(await state(later.id, later.session)).toBe('confirmed/pending')
    expect(stripe.checkout.sessions.expire).not.toHaveBeenCalledWith(later.session, expect.anything(), expect.anything())
    expect(await state(fresh.id, fresh.session)).toBe('awaiting_payment/pending')
    // The two paid holds got their "placed" emails
    expect(mocks.placed.mock.calls.map((c) => (c as unknown as [{ bookingId: string }])[0].bookingId).sort()).toEqual([missed.id, late.id].sort())

    mocks.placed.mockClear()
    await runPaymentTick()
    expect(await state(missed.id, missed.session)).toBe('confirmed/succeeded')
    expect(await state(abandoned.id, abandoned.session)).toBe('expired/canceled')
    expect(mocks.placed).not.toHaveBeenCalled()
  })

  it('pushes a session still open to a later read, so it never holds up newer ones', async () => {
    const later = await withSession('2032-05-07T19:00:00Z', { status: 'confirmed', minutesOld: 90 })
    const before = Date.now()
    await runPaymentTick()
    const { data } = await admin.from('payments').select('status, reconcile_attempts, reconcile_after').eq('stripe_checkout_session_id', later.session).single()
    expect(data).toMatchObject({ status: 'pending', reconcile_attempts: 1 })
    expect(new Date(data!.reconcile_after).getTime()).toBeGreaterThan(before)
    stripe.checkout.sessions.retrieve.mockClear()
    await runPaymentTick()
    expect(stripe.checkout.sessions.retrieve).not.toHaveBeenCalledWith(later.session, expect.anything(), expect.anything())
  })

  it("pushes each session's next read back before reading it, so one cut short is behind the others next time", async () => {
    const { session } = await withSession('2032-05-26T17:00:00Z', { status: 'confirmed', minutesOld: 90 })
    const reconcileOf = async () => (await admin.from('payments').select('reconcile_attempts, reconcile_after').eq('stripe_checkout_session_id', session).single()).data!
    const before = await reconcileOf()
    let seen: typeof before | null = null
    const read = stripe.checkout.sessions.retrieve.getMockImplementation()!
    stripe.checkout.sessions.retrieve.mockImplementation(async (id: string) => {
      // What the database holds while Stripe is being asked (the function could die right here)
      if (id === session) seen = await reconcileOf()
      return read(id)
    })
    try {
      await runPaymentTick()
    } finally {
      stripe.checkout.sessions.retrieve.mockImplementation(read)
    }
    expect(seen).toMatchObject({ reconcile_attempts: before.reconcile_attempts + 1 })
    expect(new Date(seen!.reconcile_after).getTime()).toBeGreaterThan(Date.now())
  })

  it('starts no row once its time is up, leaving the rest due for the next run', async () => {
    const { session } = await withSession('2032-05-26T19:00:00Z', { status: 'confirmed', minutesOld: 90 })
    stripe.checkout.sessions.retrieve.mockClear()
    const result = await runPaymentTick(new Date(), { deadline: new Date(Date.now() - 1) })
    expect(result.sessions.deferred).toBeGreaterThanOrEqual(1)
    expect(stripe.checkout.sessions.retrieve).not.toHaveBeenCalled()
    const { data } = await admin.from('payments').select('reconcile_attempts, reconcile_after').eq('stripe_checkout_session_id', session).single()
    expect(data!.reconcile_attempts).toBe(0)
    expect(new Date(data!.reconcile_after).getTime()).toBeLessThanOrEqual(Date.now())
  })

  it('refunds money that was never applied, and asks Stripe again for a refund it never answered', async () => {
    // Paid after the customer canceled: the money must go back, but no refund was ever made
    const { id, session } = await withSession('2032-05-08T17:00:00Z', { minutesOld: 1 })
    await admin.rpc('transition_booking', { p_booking_id: id, p_expected_status: 'awaiting_payment', p_to_status: 'canceled', p_audit: { at: new Date().toISOString(), actor: 'customer', action: 'cancel' } })
    const { data: recorded } = await admin.rpc('record_card_payment', {
      p: { booking_id: id, business_id: SEED.businessId, livemode: false, account_id: ACCOUNT, session_id: session, payment_intent_id: `pi_${session}`, charge_id: null, amount_cents: 2000, currency: 'usd', application_fee_cents: 0 } as unknown as Json,
    })
    const depositId = (recorded as { payment_id: string }).payment_id
    stripe.refunds.create.mockImplementation((async (params: { amount: number; metadata: { refund_row_id: string } }) => ({ id: `re_${params.metadata.refund_row_id}`, status: 'succeeded', amount: params.amount, metadata: (params as { metadata: Record<string, string> }).metadata })) as never)

    await runPaymentTick()
    expect(stripe.refunds.create).toHaveBeenCalledWith(expect.objectContaining({ payment_intent: `pi_${session}`, amount: 2000 }), expect.objectContaining({ stripeAccount: ACCOUNT }))
    const { data: dep } = await admin.from('payments').select('status, refunded_cents').eq('id', depositId).single()
    expect(dep).toEqual({ status: 'refunded', refunded_cents: 2000 })

    // A refund set aside whose Stripe answer was lost: Stripe made it, so it is found, not made again
    const paidHold = await withSession('2032-05-08T19:00:00Z', { minutesOld: 1 })
    pay(paidHold.session)
    const { data: applied } = await admin.rpc('record_card_payment', {
      p: { booking_id: paidHold.id, business_id: SEED.businessId, livemode: false, account_id: ACCOUNT, session_id: paidHold.session, payment_intent_id: `pi_${paidHold.session}`, charge_id: null, amount_cents: 2000, currency: 'usd', application_fee_cents: 0 } as unknown as Json,
    })
    const { data: rowId } = await admin.rpc('reserve_refund', { p_payment_id: (applied as { payment_id: string }).payment_id, p_amount: 700, p_actor: 'owner' })
    await admin.from('payments').update({ created_at: minutesAgo(30) }).eq('id', rowId as string)
    stripe.refunds.create.mockClear()
    stripe.refunds.list.mockResolvedValueOnce({ data: [{ id: 're_found', status: 'succeeded', amount: 700, metadata: { refund_row_id: rowId } }] } as never)

    await runPaymentTick()
    expect(stripe.refunds.create).not.toHaveBeenCalled()
    const { data: refundRow } = await admin.from('payments').select('status, stripe_refund_id').eq('id', rowId as string).single()
    expect(refundRow).toEqual({ status: 'succeeded', stripe_refund_id: 're_found' })
  })

  it('finishes an event whose handling crashed, syncing the session it names again', async () => {
    const { id, session } = await withSession('2032-05-06T17:00:00Z', { minutesOld: 1 })
    pay(session)
    const eventId = `evt_test_tick_${Date.now()}`
    eventIds.push(eventId)
    // Claimed by a delivery that then died; its retry is due now
    const { data: attempt } = await admin.rpc('claim_stripe_event', {
      p_id: eventId, p_type: 'checkout.session.completed', p_account: ACCOUNT, p_livemode: false,
      p_resource_kind: 'checkout_session', p_resource_id: session, p_retry_at: minutesAgo(1),
    })
    expect(attempt).toBe(1)
    await admin.schema('inscrivo').from('stripe_events').update({ claimed_at: minutesAgo(10) }).eq('id', eventId)

    const result = await runPaymentTick()
    expect(result.events.replayed).toBeGreaterThanOrEqual(1)
    expect(await state(id, session)).toBe('confirmed/succeeded')
    const { data: row } = await admin.schema('inscrivo').from('stripe_events').select('processed_at, attempts, last_error').eq('id', eventId).single()
    expect(row).toMatchObject({ attempts: 2, last_error: null })
    expect(row!.processed_at).not.toBeNull()
  })

  it('never lets failing events hold up newer ones, and gives up on one that keeps failing', async () => {
    const prefix = `evt_test_tick_stuck_${Date.now()}`
    // More failing events than one tick handles, all waiting longer than the good one
    const broken = Array.from({ length: 60 }, (_, i) => ({
      id: `${prefix}_${String(i).padStart(2, '0')}`, type: 'charge.refund.updated', account_id: ACCOUNT, livemode: false,
      resource_kind: 'refund', resource_id: `re_broken_${i}`, attempts: 1, next_attempt_at: minutesAgo(30),
    }))
    const lastTry = { ...broken[0], id: `${prefix}_last`, resource_id: 're_broken_last', attempts: 7, next_attempt_at: minutesAgo(40) }
    const { id, session } = await withSession('2032-05-07T17:00:00Z', { minutesOld: 1 })
    pay(session)
    const good = { id: `${prefix}_good`, type: 'checkout.session.completed', account_id: ACCOUNT, livemode: false, resource_kind: 'checkout_session', resource_id: session, attempts: 1, next_attempt_at: minutesAgo(1) }
    const rows = [...broken, lastTry, good]
    eventIds.push(...rows.map((r) => r.id))
    const { error } = await admin.schema('inscrivo').from('stripe_events').insert(rows)
    if (error) throw new Error(error.message)
    vi.spyOn(console, 'error').mockImplementation(() => {})

    const first = await runPaymentTick()
    expect(first.events.failed).toBe(50)
    // The first tick took the 50 oldest; each failure moved its event back, so the next tick
    // reaches the rest and the good one
    await runPaymentTick()
    expect(await state(id, session)).toBe('confirmed/succeeded')
    const { data: after } = await admin.schema('inscrivo').from('stripe_events').select('id, attempts, next_attempt_at, processed_at, dead_at, last_error').like('id', `${prefix}_%`)
    const byId = new Map((after ?? []).map((r) => [r.id, r]))
    expect(byId.get(good.id)!.processed_at).not.toBeNull()
    for (const b of broken) {
      const r = byId.get(b.id)!
      expect(r).toMatchObject({ attempts: 2, processed_at: null, dead_at: null })
      expect(new Date(r.next_attempt_at).getTime()).toBeGreaterThan(Date.now())
    }
    // Its eighth attempt failed too: given up on, with the reason kept
    expect(byId.get(lastTry.id)).toMatchObject({ attempts: 8, processed_at: null })
    expect(byId.get(lastTry.id)!.dead_at).not.toBeNull()
    expect(byId.get(lastTry.id)!.last_error).toContain('no such refund')
    // Nothing due is left from these
    const { data: due } = await admin.rpc('due_stripe_events', { p_livemode: false, p_limit: 1000 })
    expect((due ?? []).filter((e) => e.id.startsWith(prefix))).toEqual([])
  })

  it('replays an account event too, reading the account from Stripe', async () => {
    const eventId = `evt_test_tick_account_${Date.now()}`
    eventIds.push(eventId)
    accounts.set(ACCOUNT, {
      id: ACCOUNT, livemode: false,
      configuration: { merchant: { capabilities: { card_payments: { status: 'active' }, stripe_balance: { payouts: { status: 'active' } } } } },
      requirements: { entries: [] },
    })
    await admin.from('stripe_accounts').update({ payouts_enabled: false, synced_at: null }).eq('account_id', ACCOUNT)
    await admin.schema('inscrivo').from('stripe_events').insert({
      id: eventId, type: 'v2.core.account[requirements].updated', account_id: ACCOUNT, livemode: false,
      resource_kind: 'account', resource_id: ACCOUNT, attempts: 1, next_attempt_at: minutesAgo(1),
    })
    await runPaymentTick()
    const { data: account } = await admin.from('stripe_accounts').select('payouts_enabled, synced_at').eq('account_id', ACCOUNT).single()
    expect(account).toMatchObject({ payouts_enabled: true })
    expect(account!.synced_at).not.toBeNull()
    expect(mocks.expire).toHaveBeenCalledWith(SEED.businessId)
    const { data: row } = await admin.schema('inscrivo').from('stripe_events').select('processed_at').eq('id', eventId).single()
    expect(row!.processed_at).not.toBeNull()
  })
})

describe('open card sessions follow the booking', () => {
  const settleBooking = async (bookingId: string) => settleSessions(handle, BUSINESS, await markSessionsDue(SEED.businessId, false, bookingId))
  const snapshot = (id: string, payment: Record<string, unknown>) =>
    admin.from('bookings').update({ payment_snapshot: { method: null, depositCents: 2000, depositStatus: 'awaiting', paidCents: 0, ...payment } }).eq('id', id)

  it('closes a pay-later session once the deposit was received another way, and leaves the booking as it is', async () => {
    const { id, session } = await withSession('2032-05-10T17:00:00Z', { status: 'confirmed', minutesOld: 2 })
    // The owner marked it received (Zelle) while the customer was on Stripe's page
    await snapshot(id, { method: 'zelle', depositStatus: 'paid', paidCents: 2000 })
    await settleBooking(id)
    expect(stripe.checkout.sessions.expire).toHaveBeenCalledWith(session, {}, { stripeAccount: ACCOUNT })
    expect(await state(id, session)).toBe('confirmed/canceled')
  })

  it('closes a session for an old price, and keeps one that still matches what is owed', async () => {
    const changed = await withSession('2032-05-10T19:00:00Z', { status: 'confirmed', minutesOld: 2 })
    await snapshot(changed.id, { depositCents: 3000 })
    const same = await withSession('2032-05-11T17:00:00Z', { status: 'confirmed', minutesOld: 2 })
    const held = await withSession('2032-05-11T19:00:00Z', { minutesOld: 2 })
    stripe.checkout.sessions.expire.mockClear()
    for (const b of [changed, same, held]) await settleBooking(b.id)
    expect(await state(changed.id, changed.session)).toBe('confirmed/canceled')
    expect(await state(same.id, same.session)).toBe('confirmed/pending')
    expect(await state(held.id, held.session)).toBe('awaiting_payment/pending')
    expect(stripe.checkout.sessions.expire).toHaveBeenCalledTimes(1)
  })

  it('applies a payment that arrived before the session could be closed (refunded, since nothing is owed)', async () => {
    const { id, session } = await withSession('2032-05-12T17:00:00Z', { status: 'confirmed', minutesOld: 2 })
    await snapshot(id, { method: 'zelle', depositStatus: 'paid', paidCents: 2000 })
    pay(session)
    stripe.refunds.create.mockResolvedValueOnce({ id: `re_${session}`, status: 'succeeded', amount: 2000 } as never)
    await settleBooking(id)
    const { data } = await admin.from('payments').select('status, unapplied_reason').eq('stripe_checkout_session_id', session).single()
    expect(data).toMatchObject({ status: 'refunded', unapplied_reason: 'already_paid' })
  })

  it('keeps one open session per booking, and closes a row whose session was never created', async () => {
    const { id } = await withSession('2032-05-13T17:00:00Z', { status: 'confirmed', noSession: true })
    const row = (extra: Record<string, unknown> = {}) => ({ business_id: SEED.businessId, booking_id: id, provider: 'stripe', method: 'card', kind: 'deposit', amount_cents: 2000, status: 'pending', livemode: false, stripe_account_id: ACCOUNT, ...extra })
    const { data: first, error } = await admin.from('payments').insert(row({ created_at: minutesAgo(30), reconcile_after: minutesAgo(1) })).select('id').single()
    expect(error).toBeNull()
    expect((await admin.from('payments').insert(row())).error?.code).toBe('23505')
    // Started 30 minutes ago and never given a session: nobody has its URL
    await runPaymentTick()
    const { data } = await admin.from('payments').select('status, unapplied_reason').eq('id', first!.id).single()
    expect(data).toMatchObject({ status: 'canceled', unapplied_reason: 'not_started' })
  })

  it('starts a session keyed by its own row, so a failed start never blocks the next one', async () => {
    const token = generateToken()
    const { id } = await withSession('2032-05-14T17:00:00Z', { status: 'confirmed', token, noSession: true })
    const start = () => startDepositCheckout({ business: BUSINESS, bookingId: id, manageToken: token, locale: 'en' })
    stripe.checkout.sessions.create.mockRejectedValueOnce(new Error('stripe is down'))
    await expect(start()).rejects.toMatchObject({ code: 'payments_unavailable' })
    const keys = () => stripe.checkout.sessions.create.mock.calls.map((c) => (c as unknown as [unknown, { idempotencyKey: string }])[1].idempotencyKey)
    const { data: failed } = await admin.from('payments').select('id, status').eq('booking_id', id).single()
    expect(failed).toMatchObject({ status: 'canceled' })
    expect(keys().at(-1)).toBe(`checkout:${failed!.id}`)

    stripe.checkout.sessions.create.mockImplementationOnce(async (params) =>
      atStripe({ id: `cs_test_tick_start_${Date.now()}`, object: 'checkout.session', livemode: false, status: 'open', payment_status: 'unpaid', amount_total: 2000, currency: 'usd', payment_intent: null, url: 'https://checkout.stripe.test/next', metadata: (params as { metadata: Record<string, string> }).metadata }))
    expect(await start()).toEqual({ url: 'https://checkout.stripe.test/next' })
    const { data: rows } = await admin.from('payments').select('id, status, stripe_checkout_session_id').eq('booking_id', id).eq('status', 'pending')
    expect(rows).toHaveLength(1)
    expect(keys().at(-1)).toBe(`checkout:${rows![0].id}`)
    // Asking again reuses the open session
    const calls = stripe.checkout.sessions.create.mock.calls.length
    expect(await start()).toEqual({ url: 'https://checkout.stripe.test/next' })
    expect(stripe.checkout.sessions.create.mock.calls.length).toBe(calls)
  })

  it("sends the business's own fee rate with the charge, read as it is when the payment starts", async () => {
    const setRate = (bps: number) => admin.from('business_billing').update({ deposit_fee_bps: bps }).eq('business_id', SEED.businessId)
    const make = async (day: string, bps: number) => {
      const token = generateToken()
      const { id } = await withSession(day, { status: 'confirmed', token, noSession: true })
      await setRate(bps)
      stripe.checkout.sessions.create.mockClear()
      stripe.checkout.sessions.create.mockImplementationOnce(async (params) =>
        atStripe({ id: `cs_test_fee_${bps}_${Date.now()}`, object: 'checkout.session', livemode: false, status: 'open', payment_status: 'unpaid', amount_total: 2000, currency: 'usd', payment_intent: null, url: 'https://checkout.stripe.test/fee', metadata: (params as { metadata: Record<string, string> }).metadata }))
      await startDepositCheckout({ business: BUSINESS, bookingId: id, manageToken: token, locale: 'en' })
      const sent = stripe.checkout.sessions.create.mock.calls[0][0] as { payment_intent_data: { application_fee_amount?: number } }
      const { data: row } = await admin.from('payments').select('application_fee_cents').eq('booking_id', id).single()
      return { sent: sent.payment_intent_data.application_fee_amount, stored: row!.application_fee_cents }
    }
    try {
      expect(await make('2032-06-20T17:00:00Z', 0)).toEqual({ sent: undefined, stored: 0 })
      // 2.5% of the $20 deposit
      expect(await make('2032-06-21T17:00:00Z', 250)).toEqual({ sent: 50, stored: 50 })
    } finally {
      await setRate(0)
    }
  })

  it('never hands out a session for a hold let go while it was being started', async () => {
    const token = generateToken()
    const { id } = await withSession('2032-05-18T17:00:00Z', { token, noSession: true })
    // A hold just placed: long enough for a Checkout session
    await admin.from('bookings').update({ hold_expires_at: new Date(Date.now() + 40 * 60_000).toISOString() }).eq('id', id)
    let session = ''
    stripe.checkout.sessions.create.mockImplementationOnce(async (params) => {
      // While Stripe makes the session, the customer lets the hold go in another tab
      expect(await cancelHeldBooking({ business: BUSINESS, bookingId: id })).toBe('canceled')
      session = `cs_test_tick_race_${Date.now()}`
      return atStripe({ id: session, object: 'checkout.session', livemode: false, status: 'open', payment_status: 'unpaid', amount_total: 2000, currency: 'usd', payment_intent: null, url: 'https://checkout.stripe.test/race', metadata: (params as { metadata: Record<string, string> }).metadata })
    })
    stripe.checkout.sessions.expire.mockClear()
    await expect(startDepositCheckout({ business: BUSINESS, bookingId: id, manageToken: token, locale: 'en' })).rejects.toMatchObject({ code: 'not_available' })
    // The session nobody got the URL of is ended at Stripe, and its row closed
    expect(stripe.checkout.sessions.expire).toHaveBeenCalledWith(session, {}, { stripeAccount: ACCOUNT })
    expect(await state(id, session)).toBe('canceled/canceled')
  })

  it('ends the hold when a session that never reached Stripe is closed: the customer letting go, or a disconnect', async () => {
    // A start that died before Stripe answered, past the grace: its row has no session
    const unstarted = async (startIso: string) => {
      const { id } = await withSession(startIso, { noSession: true })
      const { error } = await admin.from('payments').insert({
        business_id: SEED.businessId, booking_id: id, provider: 'stripe', method: 'card', kind: 'deposit', amount_cents: 2000,
        status: 'pending', livemode: false, stripe_account_id: ACCOUNT, created_at: minutesAgo(10),
      })
      if (error) throw new Error(error.message)
      return id
    }
    const booked = async (id: string) => {
      const { data: b } = await admin.from('bookings').select('status').eq('id', id).single()
      const { data: p } = await admin.from('payments').select('status').eq('booking_id', id).single()
      return `${b!.status}/${p!.status}`
    }
    const letGo = await unstarted('2032-05-19T17:00:00Z')
    expect(await cancelHeldBooking({ business: BUSINESS, bookingId: letGo })).toBe('canceled')
    expect(await booked(letGo)).toBe('canceled/canceled')

    const disconnected = await unstarted('2032-05-19T19:00:00Z')
    await settleSessions(handle, BUSINESS, await markSessionsDue(SEED.businessId, false, disconnected), { bookingStatus: 'expired', actor: 'system', reason: 'stripe_disconnected' })
    expect(await booked(disconnected)).toBe('expired/canceled')
  })

  describe('once the business stops taking card deposits', () => {
    let restore = async () => {}
    beforeAll(async () => {
      restore = await changeBookingSettings(SEED.businessId, cardDeposits(false))
    })
    afterAll(() => restore())

    const created = (url: string) => (params: unknown) =>
      Promise.resolve(atStripe({ id: `cs_test_tick_off_${Date.now()}_${++seq}`, object: 'checkout.session', livemode: false, status: 'open', payment_status: 'unpaid', amount_total: 2000, currency: 'usd', payment_intent: null, url, metadata: (params as { metadata: Record<string, string> }).metadata }))

    it('refuses to start a payment for a deposit owed later, whatever the page showed', async () => {
      const token = generateToken()
      const { id } = await withSession('2032-05-20T17:00:00Z', { status: 'confirmed', token, noSession: true })
      const calls = stripe.checkout.sessions.create.mock.calls.length
      await expect(startDepositCheckout({ business: BUSINESS, bookingId: id, manageToken: token, locale: 'en' })).rejects.toMatchObject({ code: 'not_available' })
      expect(stripe.checkout.sessions.create.mock.calls.length).toBe(calls)
      const { data } = await admin.from('payments').select('id').eq('booking_id', id)
      expect(data).toEqual([])
    })

    it('still lets a held booking pay: card was offered when it was placed', async () => {
      const token = generateToken()
      const { id } = await withSession('2032-05-20T19:00:00Z', { token, noSession: true })
      await admin.from('bookings').update({ hold_expires_at: new Date(Date.now() + 40 * 60_000).toISOString() }).eq('id', id)
      stripe.checkout.sessions.create.mockImplementationOnce(created('https://checkout.stripe.test/held'))
      expect(await startDepositCheckout({ business: BUSINESS, bookingId: id, manageToken: token, locale: 'en' })).toEqual({ url: 'https://checkout.stripe.test/held' })
    })

    it('closes an open pay-later session (the tick, or reopening the pay page), and keeps a hold session open', async () => {
      const later = await withSession('2032-05-21T17:00:00Z', { status: 'confirmed', minutesOld: 2 })
      const held = await withSession('2032-05-21T19:00:00Z', { minutesOld: 2 })
      stripe.checkout.sessions.expire.mockClear()
      for (const b of [later, held]) await settleSessions(handle, BUSINESS, await markSessionsDue(SEED.businessId, false, b.id))
      expect(await state(later.id, later.session)).toBe('confirmed/canceled')
      expect(stripe.checkout.sessions.expire).toHaveBeenCalledWith(later.session, {}, { stripeAccount: ACCOUNT })
      expect(await state(held.id, held.session)).toBe('awaiting_payment/pending')
      expect(stripe.checkout.sessions.expire).toHaveBeenCalledTimes(1)
    })

    it('closes it when the customer comes back to pay, instead of handing out its URL', async () => {
      const token = generateToken()
      const { id, session } = await withSession('2032-05-22T17:00:00Z', { status: 'confirmed', token, minutesOld: 2 })
      await expect(startDepositCheckout({ business: BUSINESS, bookingId: id, manageToken: token, locale: 'en' })).rejects.toMatchObject({ code: 'not_available' })
      expect(await state(id, session)).toBe('confirmed/canceled')
    })
  })

  // A lock (an unpaid subscription) is not the owner's switch: the business takes no card money at
  // all, so a held booking can't finish paying either, and the time is let go or runs out
  describe('once the business is locked', () => {
    const lock = (on: boolean) => admin.from('business_billing').update({ locked_at: on ? new Date().toISOString() : null }).eq('business_id', SEED.businessId)
    beforeAll(() => lock(true))
    afterAll(() => lock(false))

    it('refuses to start a payment for a held booking, saying why, before anything reaches Stripe', async () => {
      const token = generateToken()
      const { id } = await withSession('2032-05-23T17:00:00Z', { token, noSession: true })
      const calls = stripe.checkout.sessions.create.mock.calls.length
      await expect(startDepositCheckout({ business: BUSINESS, bookingId: id, manageToken: token, locale: 'en' })).rejects.toMatchObject({ code: 'paused' })
      expect(stripe.checkout.sessions.create.mock.calls.length).toBe(calls)
      expect((await admin.from('payments').select('id').eq('booking_id', id)).data).toEqual([])
    })

    it('closes an open hold session (what the lock\'s announcement runs), so a customer still on Stripe can\'t pay', async () => {
      const held = await withSession('2032-05-23T19:00:00Z', { minutesOld: 2 })
      stripe.checkout.sessions.expire.mockClear()
      await settleSessions(handle, BUSINESS, await markSessionsDue(SEED.businessId, false, held.id))
      expect(stripe.checkout.sessions.expire).toHaveBeenCalledWith(held.session, {}, { stripeAccount: ACCOUNT })
      expect((await state(held.id, held.session)).split('/')[1]).toBe('canceled')
    })
  })

  it("keeps the time held when the customer lets go but Stripe doesn't close the payment page", async () => {
    const token = generateToken()
    const { id, session } = await withSession('2032-05-25T17:00:00Z', { token, minutesOld: 2 })
    stripe.checkout.sessions.expire.mockRejectedValueOnce(Object.assign(new Error('Stripe is down'), { statusCode: 503 }))
    // Stripe's page could still take the money: the customer is asked to try again
    await expect(cancelHeldBooking({ business: BUSINESS, bookingId: id })).rejects.toMatchObject({ code: 'unknown' })
    expect(await state(id, session)).toBe('awaiting_payment/pending')
    // Trying again once Stripe answers lets the time go
    expect(await cancelHeldBooking({ business: BUSINESS, bookingId: id })).toBe('canceled')
    expect(await state(id, session)).toBe('canceled/canceled')
  })

  it('tells the pay page a hold the customer let go from a booking the business canceled', async () => {
    const { loadBookingByToken } = await import('@/lib/booking/public')
    const { changeBookingStatus } = await import('@/lib/booking/change')
    const { auditEntry } = await import('@/lib/booking/status')
    const letGo = generateToken()
    const held = await withSession('2032-05-24T17:00:00Z', { token: letGo, noSession: true })
    expect(await cancelHeldBooking({ business: BUSINESS, bookingId: held.id })).toBe('canceled')
    expect(await loadBookingByToken(SEED.businessId, letGo)).toMatchObject({ status: 'canceled', holdEnd: 'let_go' })

    // A deposit owed later, and the business cancels the booking
    const owed = generateToken()
    const later = await withSession('2032-05-24T19:00:00Z', { status: 'confirmed', token: owed, noSession: true })
    const canceled = await changeBookingStatus(BUSINESS, { bookingId: later.id, expectedStatus: 'confirmed', to: 'canceled', audit: auditEntry({ actor: 'owner', action: 'cancel', from: 'confirmed', to: 'canceled' }) })
    expect(canceled.ok).toBe(true)
    expect(await loadBookingByToken(SEED.businessId, owed)).toMatchObject({ status: 'canceled', holdEnd: null })
  })

  it('tells the pay page a deposit paid twice from one the booking could no longer take', async () => {
    const { id, session } = await withSession('2032-05-17T17:00:00Z', { status: 'confirmed', minutesOld: 2 })
    await snapshot(id, { method: 'zelle', depositStatus: 'paid', paidCents: 2000 })
    pay(session)
    stripe.refunds.create.mockResolvedValueOnce({ id: `re_${session}`, status: 'succeeded', amount: 2000 } as never)
    expect(await syncBookingSession({ business: BUSINESS, bookingId: id, sessionId: session })).toEqual({ outcome: 'refunded', returned: 'paid_twice' })
    // The booking stands: the pay page sends the customer to it, not to book again
    expect(await state(id, session)).toBe('confirmed/refunded')
  })
})
