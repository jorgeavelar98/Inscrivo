import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import type Stripe from 'stripe'
import { SEED, adminClient, cardDeposits, changeBookingSettings } from './local'
import type { Json } from '@/lib/db/types'
import type { Role } from '@/lib/rbac'

/**
 * The dashboard's owner actions (transitionBooking, disconnectStripe) against the local stack: who
 * may close a booking that holds card money, that the refund asked for goes through even when the
 * follow-ups after the change fail, that an action on what the owner saw before a payment landed
 * is refused, and that disconnecting Stripe in one mode leaves the other alone. The member's session is stubbed with a context per role on the
 * service-role client (payments are readable by every member under RLS, so the card summary is
 * the same); Stripe and email are stubbed. Uses dates in 2032 and cleans up.
 */
const mocks = vi.hoisted(() => ({
  role: 'owner' as Role,
  cards: false as boolean | 'throws',
  send: vi.fn(async () => ({ sent: true })),
  afterChange: null as null | (() => Promise<void>),
  expire: vi.fn(),
  // The next call of this database function fails, as if the database were briefly unreachable
  failRpc: null as string | null,
}))
vi.mock('@/lib/supabase/admin', async () => {
  const { adminClient: local } = await import('./local')
  return {
    createAdminClient: () => {
      const client = local()
      return new Proxy(client, {
        get(target, key) {
          if (key === 'rpc') {
            return (name: string, args?: object) => {
              if (name !== mocks.failRpc) return target.rpc(name as never, args as never)
              mocks.failRpc = null
              return Promise.resolve({ data: null, error: { message: 'connection lost' } })
            }
          }
          const value = Reflect.get(target, key)
          return typeof value === 'function' ? value.bind(target) : value
        },
      })
    },
  }
})
vi.mock('@/lib/email/send', () => ({ sendEmail: mocks.send }))
// `mocks.afterChange` runs right after a booking change commits: something else happening in
// between an owner's check and what their action does after the change (another refund)
vi.mock('@/lib/booking/change', async (original) => {
  const real = await original<typeof import('@/lib/booking/change')>()
  return {
    ...real,
    changeBookingStatus: async (...args: Parameters<typeof real.changeBookingStatus>) => {
      const result = await real.changeBookingStatus(...args)
      await mocks.afterChange?.()
      mocks.afterChange = null
      return result
    },
  }
})
vi.mock('@/lib/cache', async (original) => ({ ...(await original<object>()), expireBusiness: mocks.expire }))
vi.mock('@/lib/payments/deposit', async (original) => ({
  ...(await original<object>()),
  cardAcceptanceCached: async () => {
    if (mocks.cards === 'throws') throw new Error('stripe_accounts read failed')
    return mocks.cards ? { hold: true, later: true } : { hold: true, later: false }
  },
}))

const ACCOUNT = 'acct_test_owner_actions'
const madeRefund = (params: { amount: number; metadata?: Record<string, string> }) =>
  ({ id: `re_owner_${Date.now()}`, object: 'refund', status: 'succeeded', amount: params.amount, metadata: params.metadata ?? {}, livemode: false }) as unknown as Stripe.Refund
const stripe = {
  paymentIntents: { retrieve: vi.fn(async (): Promise<unknown> => ({})) },
  applicationFees: { retrieve: vi.fn(async (): Promise<unknown> => ({})) },
  refunds: {
    create: vi.fn(async (params: { amount: number; metadata?: Record<string, string> }) => madeRefund(params)),
    list: vi.fn(async (): Promise<{ data: Stripe.Refund[] }> => ({ data: [] })),
  },
}
const handle = { stripe: stripe as unknown as Stripe, config: { livemode: false, secretKey: 'sk_test_unused', connectWebhookSecret: null, accountEventsSecret: null, billingWebhookSecret: null } }
vi.mock('@/lib/payments/stripe', async (original) => ({ ...(await original<object>()), getStripe: () => handle, stripeMode: () => false }))

vi.mock('@/lib/auth/access', async () => {
  const { loadBookableBusiness } = await import('@/lib/booking/public')
  const { mockRequireAccess } = await import('./local')
  return {
    requireBusinessAccess: mockRequireAccess({
      role: () => mocks.role,
      userId: () => ownerId,
      business: async (id) => (await loadBookableBusiness(id))!,
    }),
  }
})

const { saveBookingRules, transitionBooking } = await import('@/lib/booking/actions')
const { BOOKING_RULE_KEYS } = await import('@/lib/booking/settings')
const { loadBookableBusiness } = await import('@/lib/booking/public')
const { disconnectStripe, refundDeposit } = await import('@/lib/payments/actions')
const { retryUnsentRefund, settleRefund } = await import('@/lib/payments/checkout')

const admin = adminClient()
const created: string[] = []
let ownerId = ''
let staffId = ''
let customerId = ''

/** A confirmed booking whose $20 deposit was paid by card (or, with `manual`, received by Zelle). */
async function paidBooking(startIso: string, opts: { manual?: boolean } = {}) {
  const start = new Date(startIso)
  const { data: id, error } = await admin.rpc('create_booking', {
    p: {
      business_id: SEED.businessId,
      reference: `O${Math.random().toString(36).slice(2, 8).toUpperCase()}`,
      type: 'appointment',
      status: 'confirmed',
      customer_id: customerId,
      staff_id: staffId,
      starts_at: start.toISOString(),
      ends_at: new Date(start.getTime() + 3_600_000).toISOString(),
      local_date: startIso.slice(0, 10),
      payment_snapshot: { method: opts.manual ? 'zelle' : 'card', depositCents: 2000, depositStatus: 'paid', paidCents: 2000 },
      audit: [],
    } as unknown as Json,
  })
  if (error) throw new Error(error.message)
  created.push(id as string)
  if (!opts.manual) {
    const { error: payError } = await admin.from('payments').insert({
      business_id: SEED.businessId, booking_id: id as string, provider: 'stripe', method: 'card', kind: 'deposit', amount_cents: 2000,
      status: 'succeeded', livemode: false, stripe_account_id: ACCOUNT, stripe_payment_intent_id: `pi_owner_${id}`,
    })
    if (payError) throw new Error(payError.message)
  }
  return id as string
}

/** The booking's version, as the dashboard would show it */
async function versionOf(id: string) {
  const { data } = await admin.from('bookings').select('version').eq('id', id).single()
  return data!.version
}

async function statusOf(id: string) {
  const { data } = await admin.from('bookings').select('status').eq('id', id).single()
  return data!.status
}

async function refundedCents(id: string) {
  const { data } = await admin.from('payments').select('amount_cents').eq('booking_id', id).eq('kind', 'refund').eq('status', 'succeeded')
  return (data ?? []).reduce((sum, r) => sum + r.amount_cents, 0)
}

beforeAll(async () => {
  const { data: owner } = await admin.from('business_members').select('user_id').eq('business_id', SEED.businessId).eq('role', 'owner').limit(1).single()
  ownerId = owner!.user_id
  const { data: staff } = await admin.from('staff').select('id').eq('business_id', SEED.businessId).order('sort').limit(1).single()
  staffId = staff!.id
  const { data: c, error } = await admin.from('customers').insert({ business_id: SEED.businessId, name: 'Owner Actions', email: `owner.actions.${Date.now()}@example.com` }).select('id').single()
  if (error) throw error
  customerId = c.id
})

beforeEach(() => {
  mocks.role = 'owner'
  mocks.cards = false
  mocks.failRpc = null
  mocks.send.mockClear()
  stripe.refunds.create.mockReset().mockImplementation(async (params) => madeRefund(params))
  stripe.refunds.list.mockReset().mockResolvedValue({ data: [] })
  stripe.paymentIntents.retrieve.mockReset().mockResolvedValue({})
  stripe.applicationFees.retrieve.mockReset().mockResolvedValue({})
})

afterAll(async () => {
  if (created.length) await admin.from('bookings').delete().in('id', created)
  await admin.from('customers').delete().eq('id', customerId)
})

describe('owner actions on what the owner saw', () => {
  /** A confirmed booking whose $20 deposit is owed, with a card session open for it */
  async function owedBooking(startIso: string) {
    const start = new Date(startIso)
    const { data: id, error } = await admin.rpc('create_booking', {
      p: {
        business_id: SEED.businessId,
        reference: `V${Math.random().toString(36).slice(2, 8).toUpperCase()}`,
        type: 'appointment',
        status: 'confirmed',
        customer_id: customerId,
        staff_id: staffId,
        starts_at: start.toISOString(),
        ends_at: new Date(start.getTime() + 3_600_000).toISOString(),
        local_date: startIso.slice(0, 10),
        payment_snapshot: { method: null, depositCents: 2000, depositStatus: 'awaiting', paidCents: 0 },
        audit: [],
      } as unknown as Json,
    })
    if (error) throw new Error(error.message)
    created.push(id as string)
    const session = `cs_owner_${id}`
    const { error: payError } = await admin.from('payments').insert({
      business_id: SEED.businessId, booking_id: id as string, provider: 'stripe', method: 'card', kind: 'deposit', amount_cents: 2000,
      status: 'pending', livemode: false, stripe_account_id: ACCOUNT, stripe_checkout_session_id: session,
    })
    if (payError) throw new Error(payError.message)
    return { id: id as string, session }
  }

  /** The customer's card payment landing, as the webhook records it */
  async function cardPaid(id: string, session: string) {
    const { data, error } = await admin.rpc('record_card_payment', {
      p: { booking_id: id, business_id: SEED.businessId, livemode: false, account_id: ACCOUNT, session_id: session, payment_intent_id: `pi_${session}`, charge_id: `ch_${session}`, amount_cents: 2000, currency: 'usd', application_fee_cents: 0 } as unknown as Json,
    })
    if (error) throw new Error(error.message)
    expect(data).toMatchObject({ outcome: 'paid' })
  }

  async function snapshotOf(id: string) {
    const { data } = await admin.from('bookings').select('payment_snapshot').eq('id', id).single()
    return data!.payment_snapshot as { method: string | null; depositStatus: string }
  }

  it('refuses marking a deposit received by hand once the card payment landed', async () => {
    const { id, session } = await owedBooking('2032-07-07T17:00:00Z')
    const seen = await versionOf(id)
    // The customer pays while the owner looks at the booking; its status doesn't change
    await cardPaid(id, session)
    expect(await statusOf(id)).toBe('confirmed')
    const r = await transitionBooking({ businessId: SEED.businessId, bookingId: id, action: 'deposit_received', expectedStatus: 'confirmed', expectedVersion: seen })
    expect(r).toMatchObject({ ok: false, error: 'changed' })
    // Landing between the action's read and its write: the database refuses it the same way
    const { error } = await admin.rpc('transition_booking', {
      p_booking_id: id, p_expected_status: 'confirmed', p_to_status: 'confirmed', p_expected_version: seen,
      p_payment: { method: 'zelle', depositCents: 2000, depositStatus: 'paid', paidCents: 2000 } as Json,
      p_audit: { at: new Date().toISOString(), actor: 'owner', action: 'payment_received' } as Json,
    })
    expect(error?.message).toContain('STALE')
    // The card payment stays on the booking (marking it received by hand would have wiped it,
    // and the pay page would have asked the customer for the deposit again)
    expect(await snapshotOf(id)).toMatchObject({ method: 'card', depositStatus: 'paid' })
  })

  it('marks a deposit received by hand as not paid by card, even after a card hold ended', async () => {
    const { id } = await owedBooking('2032-07-09T17:00:00Z')
    // Booked with a card hold that ran out, then reopened: the snapshot still says card
    await admin.from('bookings').update({ status: 'pending', payment_snapshot: { method: 'card', depositCents: 2000, depositStatus: 'awaiting', paidCents: 0 } }).eq('id', id)
    await admin.from('payments').update({ status: 'canceled' }).eq('booking_id', id)
    mocks.send.mockClear()
    const r = await transitionBooking({ businessId: SEED.businessId, bookingId: id, action: 'deposit_received', expectedStatus: 'pending', expectedVersion: await versionOf(id) })
    expect(r).toMatchObject({ ok: true })
    expect(await snapshotOf(id)).toMatchObject({ method: null, depositStatus: 'paid', paidCents: 2000 })
    // The customer's "confirmed" email doesn't say the deposit was paid by card
    const sent = (mocks.send.mock.calls as unknown as [{ subject: string; text: string }][]).map((c) => c[0])
    expect(sent.some((e) => /^Confirmed: /.test(e.subject))).toBe(true)
    expect(sent.some((e) => /paid by card/.test(e.text))).toBe(false)
  })

  it('refuses a price change made on what the owner saw before the payment landed', async () => {
    const { id, session } = await owedBooking('2032-07-07T19:00:00Z')
    const seen = await versionOf(id)
    await cardPaid(id, session)
    const { error } = await admin.rpc('adjust_booking_price', {
      p_booking_id: id, p_expected_status: 'confirmed', p_expected_version: seen,
      p_pricing: {} as Json, p_payment: { method: null, depositCents: 2000, depositStatus: 'awaiting', paidCents: 0 } as Json,
      p_adjust_cents: 0, p_note: '', p_audit: { at: new Date().toISOString(), actor: 'owner', action: 'price_adjusted' } as Json,
    })
    expect(error?.message).toContain('STALE')
    expect(await snapshotOf(id)).toMatchObject({ method: 'card', depositStatus: 'paid' })
  })

  it('counts every change to a booking, whoever makes it', async () => {
    const { id } = await owedBooking('2032-07-08T17:00:00Z')
    const before = await versionOf(id)
    await admin.from('bookings').update({ adjustment_note: 'any write' }).eq('id', id)
    expect(await versionOf(id)).toBe(before + 1)
  })
})

describe('owner actions on a booking that holds card money', () => {
  it('leaves declining and canceling to someone who can refund', async () => {
    const id = await paidBooking('2032-07-05T17:00:00Z')
    mocks.role = 'member'
    const r = await transitionBooking({ businessId: SEED.businessId, bookingId: id, action: 'cancel', expectedStatus: 'confirmed', expectedVersion: await versionOf(id) })
    expect(r).toMatchObject({ ok: false, error: 'refund_permission' })
    expect(await statusOf(id)).toBe('confirmed')
    expect(mocks.send).not.toHaveBeenCalled()
    // What doesn't decide about the money stays theirs to do
    expect(await transitionBooking({ businessId: SEED.businessId, bookingId: id, action: 'complete', expectedStatus: 'confirmed', expectedVersion: await versionOf(id) })).toMatchObject({ ok: true })
  })

  it('lets them cancel a booking whose deposit was received another way', async () => {
    const id = await paidBooking('2032-07-05T19:00:00Z', { manual: true })
    mocks.role = 'member'
    expect(await transitionBooking({ businessId: SEED.businessId, bookingId: id, action: 'cancel', expectedStatus: 'confirmed', expectedVersion: await versionOf(id) })).toMatchObject({ ok: true, data: { status: 'canceled' } })
  })

  it('refunds what the owner asked for even when the follow-ups fail', async () => {
    const id = await paidBooking('2032-07-06T17:00:00Z')
    // The email's facts can't be read after the change (the database is briefly unreachable)
    mocks.cards = 'throws'
    const log = vi.spyOn(console, 'error').mockImplementation(() => {})
    const r = await transitionBooking({ businessId: SEED.businessId, bookingId: id, action: 'cancel', expectedStatus: 'confirmed', expectedVersion: await versionOf(id), refundCents: 2000 })
    log.mockRestore()
    expect(r).toMatchObject({ ok: true, data: { status: 'canceled', emailed: false, refund: 'sent' } })
    expect(stripe.refunds.create).toHaveBeenCalledTimes(1)
    expect(await statusOf(id)).toBe('canceled')
    expect(await refundedCents(id)).toBe(2000)
  })
})

describe("the platform's fee on a refunded deposit", () => {
  /** A paid deposit that carried a $1.00 platform fee */
  async function feeBooking(startIso: string, feeCents: number) {
    const id = await paidBooking(startIso)
    await admin.from('payments').update({ application_fee_cents: feeCents }).eq('booking_id', id).eq('kind', 'deposit')
    return id
  }
  const feeOf = async (id: string) => (await admin.from('payments').select('application_fee_cents, application_fee_refunded_cents').eq('booking_id', id).eq('kind', 'deposit').single()).data

  it('asks Stripe to give the fee back with the refund only when the deposit carried one', async () => {
    const plain = await paidBooking('2032-08-02T17:00:00Z')
    await refundDeposit({ businessId: SEED.businessId, bookingId: plain, amountCents: 500 })
    expect(stripe.refunds.create.mock.calls[0][0]).not.toHaveProperty('refund_application_fee')
    stripe.refunds.create.mockClear()
    const withFee = await feeBooking('2032-08-02T19:00:00Z', 100)
    await refundDeposit({ businessId: SEED.businessId, bookingId: withFee, amountCents: 500 })
    expect(stripe.refunds.create.mock.calls[0][0]).toMatchObject({ refund_application_fee: true, amount: 500 })
  })

  it('stores what Stripe says it gave back of the fee, not a figure of its own', async () => {
    const id = await feeBooking('2032-08-03T17:00:00Z', 100)
    // A $5 refund of a $20 deposit: Stripe returned $0.25 of the $1.00 fee
    stripe.paymentIntents.retrieve.mockResolvedValueOnce({ latest_charge: { id: 'ch_fee', application_fee: 'fee_test_1' } })
    stripe.applicationFees.retrieve.mockResolvedValueOnce({ id: 'fee_test_1', amount_refunded: 25 })
    expect(await refundDeposit({ businessId: SEED.businessId, bookingId: id, amountCents: 500 })).toMatchObject({ ok: true })
    expect(stripe.applicationFees.retrieve).toHaveBeenCalledWith('fee_test_1')
    expect(await feeOf(id)).toEqual({ application_fee_cents: 100, application_fee_refunded_cents: 25 })
  })

  it('does not fail a refund Stripe made when reading the fee back fails', async () => {
    const id = await feeBooking('2032-08-03T19:00:00Z', 100)
    stripe.paymentIntents.retrieve.mockRejectedValueOnce(new Error('stripe is slow'))
    const log = vi.spyOn(console, 'error').mockImplementation(() => {})
    expect(await refundDeposit({ businessId: SEED.businessId, bookingId: id, amountCents: 500 })).toMatchObject({ ok: true, data: { result: 'succeeded' } })
    log.mockRestore()
    expect(await feeOf(id)).toEqual({ application_fee_cents: 100, application_fee_refunded_cents: 0 })
  })

  // The review's finding: from a Stripe event, a fee read that kept failing failed the event before
  // the customer's refund email was queued, and once the event was given up the email never went
  it('queues the customer’s refund email before reading the fee back, so a failing read can’t hold it', async () => {
    const id = await feeBooking('2032-08-05T19:00:00Z', 100)
    // Stripe takes the refund but hasn't finished it: no email yet
    stripe.refunds.create.mockImplementationOnce(async (params) => ({ ...madeRefund(params), status: 'pending' }) as unknown as Stripe.Refund)
    expect(await refundDeposit({ businessId: SEED.businessId, bookingId: id, amountCents: 500 })).toMatchObject({ ok: true })
    const stripeRefundId = (await stripe.refunds.create.mock.results[0].value as { id: string }).id
    const queued = async () => (await admin.from('notification_log').select('kind').eq('booking_id', id).eq('kind', 'customer_refund')).data ?? []
    expect(await queued()).toEqual([])
    // Its event says it went through, and the fee can't be read (the account was disconnected since)
    stripe.paymentIntents.retrieve.mockRejectedValue(new Error('account not connected'))
    const log = vi.spyOn(console, 'error').mockImplementation(() => {})
    await expect(settleRefund(handle, { stripeRefundId, intentId: `pi_owner_${id}`, amountCents: 500, status: 'succeeded', fetchedAt: new Date() }, 'throw')).rejects.toThrow('account not connected')
    log.mockRestore()
    expect(await queued()).toEqual([{ kind: 'customer_refund' }])
  })

  it('shows a deposit with no fee as no fee, and skips Stripe', async () => {
    const id = await paidBooking('2032-08-04T17:00:00Z')
    stripe.paymentIntents.retrieve.mockClear()
    await refundDeposit({ businessId: SEED.businessId, bookingId: id, amountCents: 500 })
    expect(stripe.paymentIntents.retrieve).not.toHaveBeenCalled()
  })
})

describe('refunds racing each other', () => {
  it('tells the owner a refund was not sent when another one took the money first', async () => {
    const id = await paidBooking('2032-07-06T19:00:00Z')
    const { data: deposit } = await admin.from('payments').select('id').eq('booking_id', id).eq('kind', 'deposit').single()
    // Between the owner's check and their refund, someone else refunds the whole deposit
    mocks.afterChange = async () => {
      const { error } = await admin.rpc('reserve_refund', { p_payment_id: deposit!.id, p_amount: 2000, p_actor: 'owner' })
      if (error) throw new Error(error.message)
    }
    const r = await transitionBooking({ businessId: SEED.businessId, bookingId: id, action: 'cancel', expectedStatus: 'confirmed', expectedVersion: await versionOf(id), refundCents: 2000 })
    expect(r).toMatchObject({ ok: true, data: { status: 'canceled', refund: 'refund_too_large' } })
    expect(stripe.refunds.create).not.toHaveBeenCalled()
    // And from the Refund button: an error, never "refunded"
    expect(await refundDeposit({ businessId: SEED.businessId, bookingId: id, amountCents: 500 })).toMatchObject({ ok: false, error: 'refund_too_large' })
  })
})

describe("recording Stripe's answer to a refund", () => {
  const refundRows = async (id: string) => (await admin.from('payments').select('id, status, amount_cents, stripe_refund_id').eq('booking_id', id).eq('kind', 'refund')).data ?? []

  it('tells the owner a refund Stripe made was sent, even when recording it failed, and never refunds it twice', async () => {
    const id = await paidBooking('2032-07-12T19:00:00Z')
    mocks.failRpc = 'settle_refund'
    expect(await refundDeposit({ businessId: SEED.businessId, bookingId: id, amountCents: 500 })).toMatchObject({ ok: true, data: { result: 'succeeded' } })
    expect(stripe.refunds.create).toHaveBeenCalledTimes(1)
    // Not recorded yet: still set aside, so what is left to refund doesn't include it
    const [row] = await refundRows(id)
    expect(row).toMatchObject({ status: 'pending', amount_cents: 500, stripe_refund_id: null })
    expect(await refundDeposit({ businessId: SEED.businessId, bookingId: id, amountCents: 2000 })).toMatchObject({ ok: false, error: 'refund_too_large' })
    // The tick finds the refund at Stripe by its metadata and records it, without asking again
    const made = stripe.refunds.create.mock.results[0].value as Promise<Stripe.Refund>
    stripe.refunds.list.mockResolvedValue({ data: [await made] })
    const { data: deposit } = await admin.from('payments').select('stripe_payment_intent_id').eq('booking_id', id).eq('kind', 'deposit').single()
    expect(await retryUnsentRefund(handle, { id: row.id, accountId: ACCOUNT, intentId: deposit!.stripe_payment_intent_id!, amountCents: 500, note: null })).toBe('succeeded')
    expect(stripe.refunds.create).toHaveBeenCalledTimes(1)
    expect(await refundRows(id)).toEqual([expect.objectContaining({ status: 'succeeded', stripe_refund_id: (await made).id })])
    expect(await refundedCents(id)).toBe(500)
  })

  it('tells the owner a refund Stripe refused is still on its way until the refusal is recorded, since the tick asks again', async () => {
    const id = await paidBooking('2032-07-13T19:00:00Z')
    stripe.refunds.create.mockRejectedValueOnce(Object.assign(new Error('refused'), { statusCode: 400, type: 'StripeInvalidRequestError' }))
    mocks.failRpc = 'settle_refund'
    expect(await refundDeposit({ businessId: SEED.businessId, bookingId: id, amountCents: 500 })).toMatchObject({ ok: true, data: { result: 'pending' } })
    const [row] = await refundRows(id)
    expect(row).toMatchObject({ status: 'pending', stripe_refund_id: null })
    // Asking again: Stripe makes it this time, and it is recorded once
    const { data: deposit } = await admin.from('payments').select('stripe_payment_intent_id').eq('booking_id', id).eq('kind', 'deposit').single()
    expect(await retryUnsentRefund(handle, { id: row.id, accountId: ACCOUNT, intentId: deposit!.stripe_payment_intent_id!, amountCents: 500, note: null })).toBe('succeeded')
    expect(await refundedCents(id)).toBe(500)
  })

  it('tells the owner a refusal it recorded failed', async () => {
    const id = await paidBooking('2032-07-14T19:00:00Z')
    stripe.refunds.create.mockRejectedValueOnce(Object.assign(new Error('refused'), { statusCode: 400, type: 'StripeInvalidRequestError' }))
    expect(await refundDeposit({ businessId: SEED.businessId, bookingId: id, amountCents: 500 })).toMatchObject({ ok: false, error: 'refund_failed' })
    expect(await refundRows(id)).toEqual([expect.objectContaining({ status: 'failed' })])
  })
})

describe('disconnecting Stripe', () => {
  it('leaves the card switch alone, so the other Stripe mode keeps taking cards', async () => {
    // Preview (test keys) and production (live keys) share the database and the switch
    const { data: kept } = await admin.from('stripe_accounts').select('*').eq('business_id', SEED.businessId).eq('livemode', false)
    await admin.from('stripe_accounts').delete().eq('business_id', SEED.businessId).eq('livemode', false)
    await admin.from('stripe_accounts').insert({ business_id: SEED.businessId, livemode: false, account_id: ACCOUNT, charges_enabled: true })
    const restore = await changeBookingSettings(SEED.businessId, cardDeposits(true))
    try {
      expect(await disconnectStripe({ businessId: SEED.businessId })).toMatchObject({ ok: true })
      const { data: after } = await admin.from('businesses').select('booking_settings').eq('id', SEED.businessId).single()
      expect((after!.booking_settings as { payments: { card: boolean } }).payments.card).toBe(true)
      const { data: account } = await admin.from('stripe_accounts').select('disconnected_at, charges_enabled').eq('account_id', ACCOUNT).single()
      expect(account).toMatchObject({ disconnected_at: expect.any(String), charges_enabled: false })
      // Sites stop offering cards in this mode at once
      expect(mocks.expire).toHaveBeenCalledWith(SEED.businessId)
    } finally {
      await restore()
      await admin.from('stripe_accounts').delete().eq('account_id', ACCOUNT)
      if (kept?.length) await admin.from('stripe_accounts').insert(kept as never)
    }
  })
})

describe('turning card deposits off', () => {
  it('re-checks the open card sessions at once, so a deposit owed later stops being payable', async () => {
    const restore = await changeBookingSettings(SEED.businessId, cardDeposits(true))
    try {
      // A confirmed booking whose customer is on Stripe's page paying the deposit later
      const id = await paidBooking('2032-06-03T17:00:00Z', { manual: true })
      await admin.from('bookings').update({ payment_snapshot: { method: null, depositCents: 2000, depositStatus: 'awaiting', paidCents: 0 } }).eq('id', id)
      const nextHour = new Date(Date.now() + 3_600_000).toISOString()
      const { data: row, error } = await admin.from('payments').insert({
        business_id: SEED.businessId, booking_id: id, provider: 'stripe', method: 'card', kind: 'deposit', amount_cents: 2000,
        status: 'pending', livemode: false, stripe_account_id: ACCOUNT, stripe_checkout_session_id: `cs_owner_${id}`, reconcile_after: nextHour,
      }).select('id').single()
      if (error) throw new Error(error.message)

      const settings = (await loadBookableBusiness(SEED.businessId))!.bookingSettings
      const rules = Object.fromEntries(BOOKING_RULE_KEYS.map((k) => [k, settings[k]])) as Record<string, unknown>
      const before = Date.now()
      expect(await saveBookingRules({ businessId: SEED.businessId, rules: { ...rules, payments: { ...settings.payments, card: false } } })).toMatchObject({ ok: true })
      // Due now for the tick (and settled after the response): it closes what can no longer be paid
      const { data } = await admin.from('payments').select('status, reconcile_after').eq('id', row!.id).single()
      expect(new Date(data!.reconcile_after!).getTime()).toBeLessThanOrEqual(Date.now())
      expect(new Date(data!.reconcile_after!).getTime()).toBeGreaterThanOrEqual(before - 60_000)
    } finally {
      await restore()
    }
  })
})
