import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { SEED, adminClient, anonClient, changeBookingSettings, userClient } from './local'
import type { Json } from '@/lib/db/types'
import { getBooking } from '@/lib/booking/dashboard'
import { listPaymentHistory } from '@/lib/payments/history'
import { getStripeAccount } from '@/lib/payments/accounts'

/**
 * Card deposits against the local stack (migration 20261214000100): a paid Checkout session
 * applied once however often and in whatever order it arrives (record_card_payment), late money
 * for an expired hold (reinstated or flagged for refund), released holds (close_card_session),
 * refunds that can never exceed the deposit (reserve_refund / settle_refund), disputes
 * (settle_dispute), the Stripe event inbox (claim_ / finish_stripe_event, due_stripe_events) and
 * who can read or write any of it. Uses dates in 2031 and cleans up.
 */
const admin = adminClient()
const BAKERY = '44444444-4444-4444-8444-444444444444'
const ACCOUNT = 'acct_test_payments'
let staffId = ''
let customerId = ''
let bakeryCustomerId = ''
const created: string[] = []
let sessionSeq = 0

const future = (iso: string) => iso
const hold = (minutes = 33) => new Date(Date.now() + minutes * 60_000).toISOString()
// A day back, not a minute: Docker's clock on a Mac can lag the host's after sleep, and the
// database compares these with its own now()
const past = () => new Date(Date.now() - 86_400_000).toISOString()

async function book(p: Record<string, unknown>) {
  const { data, error } = await admin.rpc('create_booking', { p: p as unknown as Json })
  if (error) throw new Error(error.message)
  created.push(data as string)
  return data as string
}

/** A held appointment with a pending card payment, as startCardDeposit leaves it. */
async function heldAppointment(startIso: string, opts: { cents?: number; after?: 'pending' | 'confirmed'; minutes?: number } = {}) {
  const cents = opts.cents ?? 2000
  const start = new Date(startIso)
  const id = await book({
    business_id: SEED.businessId,
    reference: `C${Math.random().toString(36).slice(2, 8).toUpperCase()}`,
    type: 'appointment',
    status: 'awaiting_payment',
    customer_id: customerId,
    staff_id: staffId,
    starts_at: start.toISOString(),
    ends_at: new Date(start.getTime() + (opts.minutes ?? 60) * 60_000).toISOString(),
    local_date: future(startIso.slice(0, 10)),
    hold_expires_at: hold(),
    payment_snapshot: { method: 'card', depositCents: cents, depositStatus: 'awaiting', paidCents: 0, statusAfterPayment: opts.after ?? 'confirmed' },
    audit: [],
  })
  const session = await openSession(id, SEED.businessId, cents)
  return { id, session, cents }
}

async function openSession(bookingId: string, businessId: string, cents: number) {
  const session = `cs_test_${Date.now()}_${++sessionSeq}`
  const { error } = await admin.from('payments').insert({
    business_id: businessId, booking_id: bookingId, provider: 'stripe', method: 'card', kind: 'deposit',
    amount_cents: cents, status: 'pending', livemode: false, stripe_account_id: ACCOUNT, stripe_checkout_session_id: session,
  })
  if (error) throw new Error(error.message)
  return session
}

const paid = (bookingId: string, session: string, cents: number, extra: Record<string, unknown> = {}) => ({
  booking_id: bookingId,
  business_id: SEED.businessId,
  livemode: false,
  account_id: ACCOUNT,
  session_id: session,
  payment_intent_id: `pi_${session}`,
  charge_id: `ch_${session}`,
  amount_cents: cents,
  currency: 'usd',
  application_fee_cents: 0,
  ...extra,
})

async function record(p: Record<string, unknown>) {
  const { data, error } = await admin.rpc('record_card_payment', { p: p as unknown as Json })
  if (error) throw new Error(error.message)
  return data as { outcome: string; status?: string; reason?: string; payment_id?: string; due_cents?: number; applied?: boolean; from?: string | null }
}

/** A bakery order in the Wednesday 10:00 pickup window on `date`. */
async function bakeryWindow() {
  const { data: w } = await admin.from('pickup_windows').select('id, capacity').eq('business_id', BAKERY).eq('weekday', 3).eq('start_time', '10:00:00').single()
  return w!
}
function bakeryOrder(windowId: string, date: string, status: string, extra: Record<string, unknown> = {}) {
  return book({
    business_id: BAKERY,
    reference: `O${Math.random().toString(36).slice(2, 8).toUpperCase()}`,
    type: 'preorder',
    status,
    customer_id: bakeryCustomerId,
    pickup_window_id: windowId,
    starts_at: `${date}T18:00:00.000Z`,
    ends_at: `${date}T20:00:00.000Z`,
    local_date: date,
    audit: [],
    ...extra,
  })
}

/** A confirmed appointment owing its deposit later, with an open pay-later session for `sessionCents`. */
async function payLater(startIso: string, opts: { depositCents?: number; sessionCents?: number; pricing?: Record<string, unknown> } = {}) {
  const start = new Date(startIso)
  const deposit = opts.depositCents ?? 3000
  const id = await book({
    business_id: SEED.businessId, reference: `L${Math.random().toString(36).slice(2, 8).toUpperCase()}`, type: 'appointment', status: 'confirmed',
    customer_id: customerId, staff_id: staffId, starts_at: start.toISOString(), ends_at: new Date(start.getTime() + 3_600_000).toISOString(), local_date: startIso.slice(0, 10),
    payment_snapshot: { method: null, depositCents: deposit, depositStatus: 'awaiting', paidCents: 0 }, audit: [],
    ...(opts.pricing ? { pricing_snapshot: opts.pricing } : {}),
  })
  const cents = opts.sessionCents ?? deposit
  return { id, session: await openSession(id, SEED.businessId, cents), cents }
}

async function bookingRow(id: string) {
  const { data } = await admin.from('bookings').select('status, payment_snapshot, hold_expires_at, audit').eq('id', id).single()
  return data!
}

async function paymentBySession(session: string) {
  const { data } = await admin.from('payments').select('*').eq('stripe_checkout_session_id', session).single()
  return data!
}

beforeAll(async () => {
  const { data: staff } = await admin.from('staff').select('id').eq('business_id', SEED.businessId).order('sort').limit(1).single()
  staffId = staff!.id
  const { data: c1, error: e1 } = await admin.from('customers').insert({ business_id: SEED.businessId, name: 'payments.test', email: `payments.test.${Date.now()}@example.com` }).select('id').single()
  if (e1) throw e1
  customerId = c1.id
  const { data: c2, error: e2 } = await admin.from('customers').insert({ business_id: BAKERY, name: 'payments.test', email: `payments.test.${Date.now()}@example.com` }).select('id').single()
  if (e2) throw e2
  bakeryCustomerId = c2.id
})

afterAll(async () => {
  if (created.length) await admin.from('bookings').delete().in('id', created)
  await admin.from('customers').delete().in('id', [customerId, bakeryCustomerId])
  await admin.schema('inscrivo').from('stripe_events').delete().like('id', 'evt_test_payments_%')
})

describe('record_card_payment', () => {
  it('confirms a paid hold once, however often the payment arrives', async () => {
    const { id, session, cents } = await heldAppointment('2031-01-06T17:00:00Z')
    const first = await record(paid(id, session, cents))
    expect(first).toMatchObject({ outcome: 'paid', status: 'confirmed' })
    const again = await record(paid(id, session, cents))
    // A repeat says where the payment took the booking from, so the caller can finish its emails
    expect(again).toMatchObject({ outcome: 'duplicate', applied: true, from: 'awaiting_payment' })

    const row = await bookingRow(id)
    expect(row.status).toBe('confirmed')
    expect(row.hold_expires_at).toBeNull()
    expect(row.payment_snapshot).toMatchObject({ depositStatus: 'paid', paidCents: cents })
    const audit = row.audit as { action: string }[]
    expect(audit.filter((a) => a.action === 'payment_received')).toHaveLength(1)
    expect(await paymentBySession(session)).toMatchObject({ status: 'succeeded', stripe_payment_intent_id: `pi_${session}`, unapplied_reason: null })
  })

  it('applies a payment exactly once when the webhook and the success page race', async () => {
    const { id, session, cents } = await heldAppointment('2031-01-06T19:00:00Z')
    const results = await Promise.all([record(paid(id, session, cents)), record(paid(id, session, cents)), record(paid(id, session, cents))])
    expect(results.map((r) => r.outcome).sort()).toEqual(['duplicate', 'duplicate', 'paid'])
    expect((await bookingRow(id)).payment_snapshot).toMatchObject({ paidCents: cents })
  })

  it('leaves a paid booking pending when the business approves bookings itself', async () => {
    const { id, session, cents } = await heldAppointment('2031-01-06T21:00:00Z', { after: 'pending' })
    expect(await record(paid(id, session, cents))).toMatchObject({ outcome: 'paid', status: 'pending' })
  })

  it('refuses an amount or currency other than what the session asked for', async () => {
    const { id, session, cents } = await heldAppointment('2031-01-07T17:00:00Z')
    const r = await record(paid(id, session, cents - 1))
    expect(r).toMatchObject({ outcome: 'needs_refund', reason: 'amount_mismatch' })
    expect((await bookingRow(id)).status).toBe('awaiting_payment')

    const other = await heldAppointment('2031-01-07T19:00:00Z')
    expect(await record(paid(other.id, other.session, other.cents, { currency: 'eur' }))).toMatchObject({ outcome: 'needs_refund', reason: 'amount_mismatch' })
  })

  it('ignores a session from another account, mode or booking', async () => {
    const { id, session, cents } = await heldAppointment('2031-01-07T21:00:00Z')
    expect((await record(paid(id, session, cents, { account_id: 'acct_other' }))).outcome).toBe('mismatch')
    expect((await record(paid(id, session, cents, { livemode: true }))).outcome).toBe('mismatch')
    expect((await record(paid(id, 'cs_unknown', cents))).outcome).toBe('unknown_session')
    expect((await bookingRow(id)).status).toBe('awaiting_payment')
  })

  it('takes a late payment back into its slot when the slot is still free', async () => {
    const { id, session, cents } = await heldAppointment('2031-01-08T17:00:00Z')
    await admin.from('bookings').update({ hold_expires_at: past() }).eq('id', id)
    await admin.rpc('expire_stale_holds')
    expect((await bookingRow(id)).status).toBe('expired')
    expect(await record(paid(id, session, cents))).toMatchObject({ outcome: 'reinstated', status: 'confirmed' })
  })

  it('flags a late payment for refund when someone else took the slot', async () => {
    const { id, session, cents } = await heldAppointment('2031-01-08T19:00:00Z')
    await admin.from('bookings').update({ hold_expires_at: past() }).eq('id', id)
    // A new booking on the same time expires the stale hold and takes the slot
    await heldAppointment('2031-01-08T19:00:00Z')
    expect((await bookingRow(id)).status).toBe('expired')
    expect(await record(paid(id, session, cents))).toMatchObject({ outcome: 'needs_refund', reason: 'hold_lost' })
    expect((await bookingRow(id)).status).toBe('expired')
    expect(await paymentBySession(session)).toMatchObject({ status: 'succeeded', unapplied_reason: 'hold_lost' })
  })

  it('flags a late payment for refund when the day is now full', async () => {
    let restore = async () => {}
    try {
      const { id, session, cents } = await heldAppointment('2031-01-09T17:00:00Z')
      await admin.from('bookings').update({ hold_expires_at: past() }).eq('id', id)
      await admin.rpc('expire_stale_holds')
      restore = await changeBookingSettings(SEED.businessId, (s) => ({ ...s, dailyCap: 1 }))
      // Another appointment that day uses the one place
      await heldAppointment('2031-01-09T20:00:00Z')
      expect(await record(paid(id, session, cents))).toMatchObject({ outcome: 'needs_refund', reason: 'hold_lost' })
    } finally {
      await restore()
    }
  })

  it('never counts pickup orders against the appointments\' daily cap', async () => {
    // A business with a daily cap and more orders that day than the cap: an order paid after its
    // hold ended still gets its place back, as long as its window has room
    const restore = await changeBookingSettings(BAKERY, (s) => ({ ...s, dailyCap: 1 }))
    try {
      const w = await bakeryWindow()
      expect(w.capacity ?? 2).toBeGreaterThanOrEqual(2)
      const date = '2031-02-05'
      const late = await bakeryOrder(w.id, date, 'awaiting_payment', { hold_expires_at: hold(), payment_snapshot: { method: 'card', depositCents: 1500, depositStatus: 'awaiting', paidCents: 0, statusAfterPayment: 'confirmed' } })
      const session = await openSession(late, BAKERY, 1500)
      // Placing a second order isn't capped either
      await bakeryOrder(w.id, date, 'confirmed')
      await admin.from('bookings').update({ hold_expires_at: past() }).eq('id', late)
      expect(await record({ ...paid(late, session, 1500), business_id: BAKERY })).toMatchObject({ outcome: 'paid', status: 'confirmed' })
    } finally {
      await restore()
    }
  })

  it('flags a late order for refund when its pickup window filled up', async () => {
    const w = await bakeryWindow()
    const date = '2031-01-15'
    const late = await bakeryOrder(w.id, date, 'awaiting_payment', { hold_expires_at: hold(), payment_snapshot: { method: 'card', depositCents: 1500, depositStatus: 'awaiting', paidCents: 0, statusAfterPayment: 'confirmed' } })
    const session = await openSession(late, BAKERY, 1500)
    await admin.from('bookings').update({ hold_expires_at: past() }).eq('id', late)
    await admin.rpc('expire_stale_holds')
    for (let i = 0; i < (w.capacity ?? 2); i++) await bakeryOrder(w.id, date, 'confirmed')
    const r = await record({ ...paid(late, session, 1500), business_id: BAKERY })
    expect(r).toMatchObject({ outcome: 'needs_refund', reason: 'hold_lost' })
  })

  it('treats a hold past its end like an expired one, before the sweep has run', async () => {
    const w = await bakeryWindow()
    const date = '2031-01-22'
    const late = await bakeryOrder(w.id, date, 'awaiting_payment', { hold_expires_at: hold(), payment_snapshot: { method: 'card', depositCents: 1500, depositStatus: 'awaiting', paidCents: 0, statusAfterPayment: 'confirmed' } })
    const session = await openSession(late, BAKERY, 1500)
    // The hold ran out, the sweep hasn't marked it, and others took every place meanwhile
    await admin.from('bookings').update({ hold_expires_at: past() }).eq('id', late)
    for (let i = 0; i < (w.capacity ?? 2); i++) await bakeryOrder(w.id, date, 'confirmed')
    expect(await record({ ...paid(late, session, 1500), business_id: BAKERY })).toMatchObject({ outcome: 'needs_refund', reason: 'hold_lost', due_cents: 1500 })
    expect((await bookingRow(late)).status).toBe('awaiting_payment')

    // With a place still free, the late payment keeps it
    const date2 = '2031-01-29'
    const kept = await bakeryOrder(w.id, date2, 'awaiting_payment', { hold_expires_at: hold(), payment_snapshot: { method: 'card', depositCents: 1500, depositStatus: 'awaiting', paidCents: 0, statusAfterPayment: 'confirmed' } })
    const keptSession = await openSession(kept, BAKERY, 1500)
    await admin.from('bookings').update({ hold_expires_at: past() }).eq('id', kept)
    expect(await record({ ...paid(kept, keptSession, 1500), business_id: BAKERY })).toMatchObject({ outcome: 'paid', status: 'confirmed' })
  })

  it('keeps asking for the refund of money not applied until all of it is set aside', async () => {
    const { id, session, cents } = await heldAppointment('2031-01-12T17:00:00Z')
    await admin.rpc('transition_booking', { p_booking_id: id, p_expected_status: 'awaiting_payment', p_to_status: 'canceled', p_audit: { at: new Date().toISOString(), actor: 'owner', action: 'cancel' } })
    const first = await record(paid(id, session, cents))
    expect(first).toMatchObject({ outcome: 'needs_refund', reason: 'booking_canceled', due_cents: cents })
    // The refund was never asked for (or failed): a repeat asks again
    expect(await record(paid(id, session, cents))).toMatchObject({ outcome: 'needs_refund', due_cents: cents })
    const a = await admin.rpc('reserve_refund', { p_payment_id: first.payment_id!, p_amount: 500, p_actor: 'system' })
    expect(await record(paid(id, session, cents))).toMatchObject({ outcome: 'needs_refund', due_cents: cents - 500 })
    // A refused refund frees its amount again
    await admin.rpc('settle_refund', { p: { refund_row_id: a.data, status: 'failed', livemode: false } as unknown as Json })
    expect(await record(paid(id, session, cents))).toMatchObject({ outcome: 'needs_refund', due_cents: cents })
    await admin.rpc('reserve_refund', { p_payment_id: first.payment_id!, p_amount: cents, p_actor: 'system' })
    expect(await record(paid(id, session, cents))).toMatchObject({ outcome: 'duplicate', applied: false })
  })

  it('takes a pay-later deposit only on a final price, for exactly what is owed', async () => {
    const estimate = await payLater('2031-01-13T19:00:00Z', { pricing: { totalCents: 6000, isEstimate: true } })
    expect(await record(paid(estimate.id, estimate.session, estimate.cents))).toMatchObject({ outcome: 'needs_refund', reason: 'estimate' })
    expect((await bookingRow(estimate.id)).payment_snapshot).toMatchObject({ depositStatus: 'awaiting', paidCents: 0 })

    // The price changed while the session was open: the old amount goes back
    const changed = await payLater('2031-01-13T21:00:00Z', { depositCents: 3000, sessionCents: 2000 })
    expect(await record(paid(changed.id, changed.session, changed.cents))).toMatchObject({ outcome: 'needs_refund', reason: 'amount_mismatch' })
  })

  it('flags money for a canceled booking, or for a deposit already paid, for refund', async () => {
    const { id, session, cents } = await heldAppointment('2031-01-10T17:00:00Z')
    await admin.rpc('transition_booking', { p_booking_id: id, p_expected_status: 'awaiting_payment', p_to_status: 'canceled', p_audit: { at: new Date().toISOString(), actor: 'owner', action: 'cancel' } })
    expect(await record(paid(id, session, cents))).toMatchObject({ outcome: 'needs_refund', reason: 'booking_canceled' })

    const other = await heldAppointment('2031-01-10T19:00:00Z')
    await record(paid(other.id, other.session, other.cents))
    // A second session for a deposit that is already paid
    const second = await openSession(other.id, SEED.businessId, other.cents)
    expect(await record(paid(other.id, second, other.cents))).toMatchObject({ outcome: 'needs_refund', reason: 'already_paid' })
  })

  it('records a pay-later deposit on a confirmed booking without changing its status', async () => {
    const { id, session } = await payLater('2031-01-13T17:00:00Z')
    expect(await record(paid(id, session, 3000))).toMatchObject({ outcome: 'paid', status: 'confirmed' })
    expect((await bookingRow(id)).payment_snapshot).toMatchObject({ method: 'card', depositStatus: 'paid', paidCents: 3000 })
  })

  it('confirms a pending booking paid later only when the business confirms on its own', async () => {
    const pending = async (startIso: string, after?: 'pending' | 'confirmed') => {
      const start = new Date(startIso)
      const id = await book({
        business_id: SEED.businessId, reference: `P${Math.random().toString(36).slice(2, 8).toUpperCase()}`, type: 'appointment', status: 'pending',
        customer_id: customerId, staff_id: staffId, starts_at: start.toISOString(), ends_at: new Date(start.getTime() + 3_600_000).toISOString(), local_date: startIso.slice(0, 10),
        payment_snapshot: { method: null, depositCents: 2500, depositStatus: 'awaiting', paidCents: 0, ...(after ? { statusAfterPayment: after } : {}) }, audit: [],
      })
      return { id, session: await openSession(id, SEED.businessId, 2500) }
    }
    const auto = await pending('2031-02-10T17:00:00Z', 'confirmed')
    expect(await record(paid(auto.id, auto.session, 2500))).toMatchObject({ outcome: 'paid', status: 'confirmed' })
    const row = await bookingRow(auto.id)
    expect(row.status).toBe('confirmed')
    expect(row.audit).toEqual([expect.objectContaining({ action: 'payment_received', from: 'pending', to: 'confirmed' })])

    // The business approves each booking, or an older booking that never said: it stays pending
    for (const [iso, after] of [['2031-02-10T19:00:00Z', 'pending'], ['2031-02-11T17:00:00Z', undefined]] as const) {
      const b = await pending(iso, after)
      expect(await record(paid(b.id, b.session, 2500))).toMatchObject({ outcome: 'paid', status: 'pending' })
      expect((await bookingRow(b.id)).payment_snapshot).toMatchObject({ depositStatus: 'paid', paidCents: 2500 })
    }
  })
})

describe('close_card_session', () => {
  it('releases a hold when its session ends unpaid, once', async () => {
    const { id, session } = await heldAppointment('2031-01-14T17:00:00Z')
    const close = (p: Record<string, unknown>) => admin.rpc('close_card_session', { p: p as unknown as Json })
    const first = await close({ session_id: session, payment_status: 'canceled', booking_status: 'expired' })
    expect(first.data).toMatchObject({ outcome: 'closed', status: 'expired' })
    expect((await bookingRow(id)).status).toBe('expired')
    expect((await paymentBySession(session)).status).toBe('canceled')
    const again = await close({ session_id: session, payment_status: 'canceled', booking_status: 'expired' })
    expect(again.data).toMatchObject({ outcome: 'already_closed' })
  })

  it('lets the customer give up a hold (canceled), and money that still arrives is flagged', async () => {
    const { id, session, cents } = await heldAppointment('2031-01-14T19:00:00Z')
    await admin.rpc('close_card_session', { p: { session_id: session, payment_status: 'canceled', booking_status: 'canceled', actor: 'customer' } })
    expect((await bookingRow(id)).status).toBe('canceled')
    // The session was paid just before it was closed: the money is recorded and must go back
    await admin.from('payments').update({ status: 'pending' }).eq('stripe_checkout_session_id', session)
    expect(await record(paid(id, session, cents))).toMatchObject({ outcome: 'needs_refund', reason: 'booking_canceled' })
  })
})

describe('refunds', () => {
  async function paidDeposit(startIso: string, cents = 5000) {
    const held = await heldAppointment(startIso, { cents })
    const r = await record(paid(held.id, held.session, cents))
    return { ...held, depositId: r.payment_id! }
  }
  const reserve = (paymentId: string, amount: number) =>
    admin.rpc('reserve_refund', { p_payment_id: paymentId, p_amount: amount, p_actor: 'owner' })
  const settle = (p: Record<string, unknown>) => admin.rpc('settle_refund', { p: { livemode: false, ...p } as unknown as Json })

  it('never sets aside more than was paid, even with refunds at once', async () => {
    const { depositId } = await paidDeposit('2031-01-20T17:00:00Z')
    const results = await Promise.all([reserve(depositId, 3000), reserve(depositId, 3000)])
    expect(results.filter((r) => !r.error)).toHaveLength(1)
    expect(results.find((r) => r.error)?.error?.message).toContain('REFUND_TOO_LARGE')
    expect((await reserve(depositId, 0)).error?.message).toContain('REFUND_TOO_LARGE')
    expect((await reserve(depositId, 2000)).error).toBeNull()
    expect((await reserve(depositId, 1)).error?.message).toContain('REFUND_TOO_LARGE')
  })

  it('counts a refund once it succeeds, and marks the deposit refunded when all of it is back', async () => {
    const { id, depositId } = await paidDeposit('2031-01-20T19:00:00Z')
    const a = await reserve(depositId, 2000)
    const first = await settle({ refund_row_id: a.data, stripe_refund_id: `re_${depositId}_a`, status: 'succeeded' })
    expect(first.data).toMatchObject({ outcome: 'ok', refunded_cents: 2000, newly_succeeded: true })
    // The webhook for the same refund changes nothing
    const repeat = await settle({ stripe_refund_id: `re_${depositId}_a`, status: 'succeeded', amount_cents: 2000 })
    expect(repeat.data).toMatchObject({ refunded_cents: 2000, newly_succeeded: false })
    expect((await bookingRow(id)).payment_snapshot).toMatchObject({ depositStatus: 'paid', refundedCents: 2000 })

    const b = await reserve(depositId, 3000)
    await settle({ refund_row_id: b.data, stripe_refund_id: `re_${depositId}_b`, status: 'succeeded' })
    const { data: deposit } = await admin.from('payments').select('status, refunded_cents').eq('id', depositId).single()
    expect(deposit).toEqual({ status: 'refunded', refunded_cents: 5000 })
    expect((await bookingRow(id)).payment_snapshot).toMatchObject({ depositStatus: 'refunded', refundedCents: 5000 })
    const audit = (await bookingRow(id)).audit as { action: string }[]
    expect(audit.filter((x) => x.action === 'refunded')).toHaveLength(2)
  })

  it('frees the amount again when a refund fails', async () => {
    const { depositId } = await paidDeposit('2031-01-21T17:00:00Z')
    const a = await reserve(depositId, 5000)
    await settle({ refund_row_id: a.data, status: 'failed' })
    expect((await reserve(depositId, 5000)).error).toBeNull()
  })

  it('records a refund the business made in its own Stripe dashboard', async () => {
    const { id, depositId, session } = await paidDeposit('2031-01-21T19:00:00Z')
    const r = await settle({ payment_intent_id: `pi_${session}`, stripe_refund_id: `re_outside_${depositId}`, amount_cents: 1000, status: 'succeeded' })
    expect(r.data).toMatchObject({ outcome: 'ok', refunded_cents: 1000, newly_succeeded: true })
    const { data: rows } = await admin.from('payments').select('kind, actor, amount_cents').eq('refund_of', depositId)
    expect(rows).toEqual([{ kind: 'refund', actor: 'stripe', amount_cents: 1000 }])
    expect((await bookingRow(id)).payment_snapshot).toMatchObject({ refundedCents: 1000 })
    expect((await settle({ payment_intent_id: 'pi_unknown', stripe_refund_id: 're_x', amount_cents: 1, status: 'succeeded' })).data).toMatchObject({ outcome: 'unknown_payment' })
  })

  it('keeps the newest Stripe read when two syncs of the same refund race', async () => {
    const { depositId } = await paidDeposit('2031-01-31T17:00:00Z')
    const a = await reserve(depositId, 1000)
    const at = (msAgo: number) => new Date(Date.now() - msAgo).toISOString()
    const refundId = `re_race_${depositId}`
    expect((await settle({ refund_row_id: a.data, stripe_refund_id: refundId, status: 'succeeded', fetched_at: at(1000) })).data).toMatchObject({ outcome: 'ok', newly_succeeded: true })
    // A slower sync that read the refund earlier, while it was still pending, changes nothing
    expect((await settle({ refund_row_id: a.data, stripe_refund_id: refundId, status: 'pending', fetched_at: at(5000) })).data).toMatchObject({ outcome: 'stale' })
    const refundRow = async () => (await admin.from('payments').select('status').eq('id', a.data!).single()).data!.status
    const depositRow = async () => (await admin.from('payments').select('refunded_cents').eq('id', depositId).single()).data!.refunded_cents
    expect(await refundRow()).toBe('succeeded')
    expect(await depositRow()).toBe(1000)
    // A newer read still moves it on: Stripe documents no final refund status
    expect((await settle({ refund_row_id: a.data, stripe_refund_id: refundId, status: 'failed', fetched_at: at(0) })).data).toMatchObject({ outcome: 'ok' })
    expect(await refundRow()).toBe('failed')
    expect(await depositRow()).toBe(0)
  })

  it('refunds money that was never applied without touching the booking', async () => {
    const { id, session, cents } = await heldAppointment('2031-01-22T17:00:00Z')
    await admin.rpc('transition_booking', { p_booking_id: id, p_expected_status: 'awaiting_payment', p_to_status: 'canceled', p_audit: { at: new Date().toISOString(), actor: 'owner', action: 'cancel' } })
    const r = await record(paid(id, session, cents))
    const a = await reserve(r.payment_id!, cents)
    await settle({ refund_row_id: a.data, stripe_refund_id: `re_unapplied_${id}`, status: 'succeeded' })
    const row = await bookingRow(id)
    expect(row.payment_snapshot).toMatchObject({ depositStatus: 'awaiting', paidCents: 0 })
    expect((await paymentBySession(session)).status).toBe('refunded')
  })
})

describe('unapplied_refunds_due', () => {
  const due = async () => {
    const { data, error } = await admin.rpc('unapplied_refunds_due', { p_livemode: false, p_limit: 500 })
    if (error) throw new Error(error.message)
    return data as { payment_id: string; due_cents: number; unapplied_reason: string; payment_intent_id: string }[]
  }

  it('lists money not applied until refunds cover it, and gives up after repeated refusals', async () => {
    const { id, session, cents } = await heldAppointment('2031-01-23T17:00:00Z')
    await admin.rpc('transition_booking', { p_booking_id: id, p_expected_status: 'awaiting_payment', p_to_status: 'canceled', p_audit: { at: new Date().toISOString(), actor: 'owner', action: 'cancel' } })
    const { payment_id: depositId } = await record(paid(id, session, cents))
    const mine = async () => (await due()).find((r) => r.payment_id === depositId)
    expect(await mine()).toMatchObject({ due_cents: cents, unapplied_reason: 'booking_canceled', payment_intent_id: `pi_${session}` })

    const part = await admin.rpc('reserve_refund', { p_payment_id: depositId!, p_amount: 500, p_actor: 'system' })
    expect((await mine())?.due_cents).toBe(cents - 500)
    await admin.rpc('settle_refund', { p: { refund_row_id: part.data, status: 'failed', livemode: false } as unknown as Json })
    for (let i = 0; i < 3; i++) {
      const r = await admin.rpc('reserve_refund', { p_payment_id: depositId!, p_amount: cents, p_actor: 'system' })
      await admin.rpc('settle_refund', { p: { refund_row_id: r.data, status: 'failed', livemode: false } as unknown as Json })
    }
    // Four refusals: still retried; the fifth stops it
    expect((await mine())?.due_cents).toBe(cents)
    const last = await admin.rpc('reserve_refund', { p_payment_id: depositId!, p_amount: cents, p_actor: 'system' })
    await admin.rpc('settle_refund', { p: { refund_row_id: last.data, status: 'failed', livemode: false } as unknown as Json })
    expect(await mine()).toBeUndefined()
  })

  it('leaves out money applied to its booking, and money already on its way back', async () => {
    const { depositId } = await (async () => {
      const held = await heldAppointment('2031-01-23T19:00:00Z')
      const r = await record(paid(held.id, held.session, held.cents))
      return { depositId: r.payment_id! }
    })()
    expect((await due()).some((r) => r.payment_id === depositId)).toBe(false)

    const { id, session, cents } = await heldAppointment('2031-01-24T17:00:00Z')
    await admin.rpc('transition_booking', { p_booking_id: id, p_expected_status: 'awaiting_payment', p_to_status: 'canceled', p_audit: { at: new Date().toISOString(), actor: 'owner', action: 'cancel' } })
    const { payment_id: unapplied } = await record(paid(id, session, cents))
    await admin.rpc('reserve_refund', { p_payment_id: unapplied!, p_amount: cents, p_actor: 'system' })
    expect((await due()).some((r) => r.payment_id === unapplied)).toBe(false)
  })
})

describe('settle_dispute', () => {
  const at = (msAgo: number) => new Date(Date.now() - msAgo).toISOString()
  const settleDispute = (session: string, p: Record<string, unknown> = {}) =>
    admin.rpc('settle_dispute', {
      p: {
        business_id: SEED.businessId, account_id: ACCOUNT, livemode: false, payment_intent_id: `pi_${session}`,
        stripe_dispute_id: `du_${session}`, status: 'needs_response', reason: 'fraudulent', amount_cents: 2000, currency: 'usd',
        due_by: '2031-02-20T23:59:59Z', fetched_at: at(0), ...p,
      } as unknown as Json,
    })
  async function disputedDeposit(startIso: string) {
    const held = await heldAppointment(startIso)
    const r = await record(paid(held.id, held.session, held.cents))
    return { ...held, depositId: r.payment_id! }
  }
  const depositStatus = async (id: string) => (await admin.from('payments').select('dispute_status').eq('id', id).single()).data!.dispute_status

  it('says once that a dispute opened and once that it was decided, and ignores older reads', async () => {
    const { session, depositId } = await disputedDeposit('2031-02-03T17:00:00Z')
    expect((await settleDispute(session, { fetched_at: at(3000) })).data).toMatchObject({ outcome: 'ok', opened: true, closed: false })
    expect((await settleDispute(session, { status: 'under_review', fetched_at: at(2000) })).data).toMatchObject({ outcome: 'ok', opened: false, closed: false })
    expect(await depositStatus(depositId)).toBe('under_review')
    expect((await settleDispute(session, { status: 'won', fetched_at: at(1000) })).data).toMatchObject({ outcome: 'ok', opened: false, closed: true })
    // The same answer again, then a slower read from before the decision: nothing changes
    expect((await settleDispute(session, { status: 'won', fetched_at: at(1000) })).data).toMatchObject({ outcome: 'ok', closed: false })
    expect((await settleDispute(session, { status: 'under_review', fetched_at: at(2500) })).data).toMatchObject({ outcome: 'stale' })
    expect(await depositStatus(depositId)).toBe('won')
    const { data: rows } = await admin.from('payment_disputes').select('status, amount_cents, due_by').eq('payment_id', depositId)
    expect(rows).toEqual([{ status: 'won', amount_cents: 2000, due_by: '2031-02-20T23:59:59+00:00' }])
  })

  it('shows an open dispute on the deposit over a decided one (a payment can be disputed twice)', async () => {
    const { session, depositId } = await disputedDeposit('2031-02-03T19:00:00Z')
    await settleDispute(session, { status: 'lost' })
    expect(await depositStatus(depositId)).toBe('lost')
    expect((await settleDispute(session, { stripe_dispute_id: `du_${session}_2`, status: 'warning_needs_response' })).data).toMatchObject({ opened: true })
    expect(await depositStatus(depositId)).toBe('warning_needs_response')
    // A lost dispute can still turn into a win (Stripe's late win)
    expect((await settleDispute(session, { status: 'won' })).data).toMatchObject({ outcome: 'ok', closed: true })
    expect(await depositStatus(depositId)).toBe('warning_needs_response')
  })

  it('ignores disputes on payments of another account, business or mode', async () => {
    const { session, depositId } = await disputedDeposit('2031-02-03T21:00:00Z')
    expect((await settleDispute(session, { account_id: 'acct_someone_else' })).data).toMatchObject({ outcome: 'unknown_payment' })
    expect((await settleDispute(session, { business_id: BAKERY })).data).toMatchObject({ outcome: 'unknown_payment' })
    expect((await settleDispute(session, { livemode: true })).data).toMatchObject({ outcome: 'mismatch' })
    expect(await depositStatus(depositId)).toBeNull()
  })
})

describe('Stripe event inbox', () => {
  const minutes = (n: number) => new Date(Date.now() + n * 60_000).toISOString()
  const claim = (id: string) =>
    admin.rpc('claim_stripe_event', {
      p_id: id, p_type: 'checkout.session.completed', p_account: ACCOUNT, p_livemode: false,
      p_resource_kind: 'checkout_session', p_resource_id: `cs_${id}`, p_retry_at: minutes(5),
    })
  const fail = (id: string, retryAt: string, maxAttempts = 8) =>
    admin.rpc('finish_stripe_event', { p_id: id, p_error: 'boom', p_retry_at: retryAt, p_max_attempts: maxAttempts })
  const row = async (id: string) =>
    (await admin.schema('inscrivo').from('stripe_events').select('attempts, last_error, processed_at, dead_at, next_attempt_at, resource_kind, resource_id').eq('id', id).single()).data!

  it('lets one delivery process an event at a time, and a retry after a failure', async () => {
    const id = `evt_test_payments_${Date.now()}`
    expect((await claim(id)).data).toBe(1)
    // Another delivery while the first is still working
    expect((await claim(id)).data).toBeNull()
    await fail(id, minutes(-1))
    expect((await claim(id)).data).toBe(2)
    await admin.rpc('finish_stripe_event', { p_id: id })
    expect((await claim(id)).data).toBeNull()
    // Two processing attempts; refused claims don't count
    expect(await row(id)).toMatchObject({ attempts: 2, last_error: null, dead_at: null, resource_kind: 'checkout_session', resource_id: `cs_${id}` })
    expect((await row(id)).processed_at).toBeTruthy()
  })

  it('lists events due again oldest first, and leaves out those not due yet or given up on', async () => {
    const prefix = `evt_test_payments_due_${Date.now()}`
    const [older, newer, later, dead] = ['older', 'newer', 'later', 'dead'].map((n) => `${prefix}_${n}`)
    for (const id of [older, newer, later, dead]) await claim(id)
    await fail(older, minutes(-10))
    await fail(newer, minutes(-3))
    await fail(later, minutes(30))
    await fail(dead, minutes(-10), 1)
    const { data, error } = await admin.rpc('due_stripe_events', { p_livemode: false, p_limit: 1000 })
    expect(error).toBeNull()
    expect((data ?? []).map((e) => e.id).filter((id) => id.startsWith(prefix))).toEqual([older, newer])
    expect(await row(dead)).toMatchObject({ attempts: 1, last_error: 'boom' })
    expect((await row(dead)).dead_at).toBeTruthy()
    // A delivery from Stripe can still claim an event given up on
    expect((await claim(dead)).data).toBe(2)
  })
})

describe('dashboard reads', () => {
  // The dashboard counts only payments in this deployment's Stripe mode (a test key here)
  beforeAll(() => vi.stubEnv('STRIPE_SECRET_KEY_TEST', 'sk_test_unused'))
  afterAll(() => vi.unstubAllEnvs())

  it("shows a member the booking's card deposit, refunds and history through their own client", async () => {
    const held = await heldAppointment('2031-01-27T17:00:00Z', { cents: 4000 })
    const { payment_id: depositId } = await record(paid(held.id, held.session, 4000))
    const done = await admin.rpc('reserve_refund', { p_payment_id: depositId!, p_amount: 1500, p_actor: 'owner' })
    await admin.rpc('settle_refund', { p: { refund_row_id: done.data, stripe_refund_id: `re_${depositId}_dash`, status: 'succeeded', livemode: false } as unknown as Json })
    await admin.rpc('reserve_refund', { p_payment_id: depositId!, p_amount: 500, p_actor: 'owner' })

    const { client } = await userClient(SEED.ownerEmail)
    const booking = await getBooking(client, SEED.businessId, held.id)
    expect(booking?.card).toEqual({ depositId, paidCents: 4000, refundedCents: 1500, pendingRefundCents: 500, refundableCents: 2000, disputeStatus: null })

    // A live-mode payment on a booking (production shares the database) never shows on a test
    // deployment, so it can't offer a refund this deployment can't make
    const other = await heldAppointment('2031-01-27T19:00:00Z', { cents: 4000 })
    await admin.from('payments').update({ livemode: true, status: 'succeeded' }).eq('booking_id', other.id)
    expect((await getBooking(client, SEED.businessId, other.id))?.card).toBeNull()

    const history = await listPaymentHistory(client, SEED.businessId, false, 'all')
    const mine = history.filter((e) => e.booking?.id === held.id)
    expect(mine.map((e) => [e.kind, e.status, e.amountCents]).sort()).toEqual([
      ['deposit', 'succeeded', 4000],
      ['refund', 'pending', 500],
      ['refund', 'succeeded', 1500],
    ])
    expect(mine[0].booking?.reference).toBeTruthy()
    const refunds = await listPaymentHistory(client, SEED.businessId, false, 'refunds')
    expect(refunds.every((e) => e.kind === 'refund')).toBe(true)
    // Live-mode rows are another deployment's
    expect((await listPaymentHistory(client, SEED.businessId, true, 'all')).filter((e) => e.booking?.id === held.id)).toEqual([])

    const { client: outsider } = await userClient('outsider.payments@example.com')
    expect(await listPaymentHistory(outsider, SEED.businessId, false, 'all')).toEqual([])
    expect(await getBooking(outsider, SEED.businessId, held.id)).toBeNull()
  })
})

describe('payments RLS', () => {
  // Stripe accounts connected locally by hand (test mode) are put back after these tests
  let saved: Record<string, unknown>[] = []
  beforeAll(async () => {
    const { data } = await admin.from('stripe_accounts').select('*').eq('business_id', SEED.businessId).eq('livemode', false)
    saved = data ?? []
    await admin.from('stripe_accounts').delete().eq('business_id', SEED.businessId).eq('livemode', false)
    await admin.from('stripe_accounts').insert({ business_id: SEED.businessId, livemode: false, account_id: ACCOUNT })
  })

  it('hides payments and Stripe accounts from visitors and other businesses', async () => {
    const anon = anonClient()
    const { client: outsider } = await userClient('outsider.payments@example.com')
    for (const client of [anon, outsider]) {
      for (const table of ['payments', 'stripe_accounts', 'payment_disputes'] as const) {
        const { data } = await client.from(table).select('business_id').eq('business_id', SEED.businessId)
        expect(data ?? [], table).toEqual([])
      }
    }
  })

  it('lets members read but never write payments, and keeps the money functions server-only', async () => {
    const { client } = await userClient(SEED.ownerEmail)
    const read = await client.from('payments').select('id').eq('business_id', SEED.businessId)
    expect(read.data?.length).toBeGreaterThan(0)
    const account = await client.from('stripe_accounts').select('account_id').eq('business_id', SEED.businessId)
    expect(account.data?.length).toBe(1)

    const id = read.data![0].id
    await client.from('payments').update({ amount_cents: 1 }).eq('id', id)
    const { data: after } = await admin.from('payments').select('amount_cents').eq('id', id).single()
    expect(after?.amount_cents).not.toBe(1)
    const insert = await client.from('payments').insert({ business_id: SEED.businessId, booking_id: created[0], provider: 'stripe', method: 'card', amount_cents: 1 })
    expect(insert.error).toBeTruthy()
    const forged = await client.from('stripe_accounts').update({ charges_enabled: true }).eq('business_id', SEED.businessId).select()
    expect(forged.data ?? []).toEqual([])

    for (const [fn, args] of [
      ['record_card_payment', { p: {} }],
      ['close_card_session', { p: {} }],
      ['reserve_refund', { p_payment_id: id, p_amount: 1, p_actor: 'owner' }],
      ['settle_refund', { p: {} }],
      ['settle_dispute', { p: {} }],
      ['claim_stripe_event', { p_id: 'x', p_type: 'x', p_account: 'x', p_livemode: false, p_resource_kind: 'x', p_resource_id: 'x', p_retry_at: new Date().toISOString() }],
      ['finish_stripe_event', { p_id: 'x' }],
      ['due_stripe_events', { p_livemode: false }],
      ['unapplied_refunds_due', { p_livemode: false }],
    ] as const) {
      const { error } = await client.rpc(fn as 'settle_refund', args as never)
      expect(error?.message, fn).toMatch(/permission denied/)
    }
  })

  it('reads the stripe_events table from the service role only', async () => {
    const { client } = await userClient(SEED.ownerEmail)
    const { data } = await client.schema('inscrivo').from('stripe_events').select('id').limit(1)
    expect(data ?? []).toEqual([])
  })

  afterAll(async () => {
    await admin.from('stripe_accounts').delete().eq('business_id', SEED.businessId).eq('livemode', false)
    if (saved.length) await admin.from('stripe_accounts').insert(saved as never)
  })
})

describe('stripe accounts history', () => {
  const OLD = 'acct_test_history_old'
  const NEW = 'acct_test_history_new'
  let saved: Record<string, unknown>[] = []
  beforeAll(async () => {
    const { data } = await admin.from('stripe_accounts').select('*').eq('business_id', SEED.businessId).eq('livemode', false)
    saved = data ?? []
    await admin.from('stripe_accounts').delete().eq('business_id', SEED.businessId).eq('livemode', false)
  })
  afterAll(async () => {
    await admin.from('stripe_accounts').delete().eq('business_id', SEED.businessId).eq('livemode', false)
    if (saved.length) await admin.from('stripe_accounts').insert(saved as never)
  })

  it('keeps a disconnected account next to the new one, with one active at a time', async () => {
    expect((await admin.from('stripe_accounts').insert({ business_id: SEED.businessId, livemode: false, account_id: OLD, charges_enabled: true, created_at: past() })).error).toBeNull()
    // A second active account for the same business and mode is refused
    expect((await admin.from('stripe_accounts').insert({ business_id: SEED.businessId, livemode: false, account_id: NEW })).error?.message).toMatch(/stripe_accounts_active_idx/)

    await admin.from('stripe_accounts').update({ disconnected_at: new Date().toISOString(), charges_enabled: false }).eq('account_id', OLD)
    expect((await getStripeAccount(admin, SEED.businessId, false))?.disconnectedAt).toBeTruthy()
    expect((await admin.from('stripe_accounts').insert({ business_id: SEED.businessId, livemode: false, account_id: NEW })).error).toBeNull()

    // The page shows the new account; the old one still leads to the business (its refunds, disputes)
    expect(await getStripeAccount(admin, SEED.businessId, false)).toMatchObject({ accountId: NEW, disconnectedAt: null })
    const { data: old } = await admin.from('stripe_accounts').select('business_id').eq('account_id', OLD).eq('livemode', false).single()
    expect(old?.business_id).toBe(SEED.businessId)
  })
})
