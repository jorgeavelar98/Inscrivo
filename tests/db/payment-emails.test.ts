import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { SEED, adminClient, anonClient, userClient } from './local'
import type { Json } from '@/lib/db/types'

/**
 * Booking emails against the local stack: who gets which email, that each goes out once however
 * often it is triggered, and that one that fails is sent later by the tick (the outbox,
 * src/lib/email/outbox.ts). Sending is stubbed, so nothing leaves the machine. Uses dates in 2032
 * and cleans up.
 */
type Sent = { to: string; subject: string; text: string }
const mocks = vi.hoisted(() => ({ cards: false as boolean | 'throws', send: vi.fn<(email: Sent) => Promise<{ sent: boolean; permanent?: boolean }>>(async () => ({ sent: true })) }))
vi.mock('@/lib/supabase/admin', async () => {
  const { adminClient: local } = await import('./local')
  return { createAdminClient: () => local() }
})
vi.mock('@/lib/email/send', () => ({ sendEmail: mocks.send }))
// Whether the business takes cards is decided by Stripe and its account; here it is a switch
vi.mock('@/lib/payments/deposit', () => ({
  cardAcceptanceCached: async () => {
    // 'throws': reading the business's Stripe account fails (the database is briefly unreachable)
    if (mocks.cards === 'throws') throw new Error('stripe_accounts read failed')
    // On: every purpose; off: the owner's switch is off (a hold still finishes)
    return mocks.cards ? { hold: true, later: true } : { hold: true, later: false }
  },
}))

const { notifyDepositPaidLater, notifyDisputeOpened, notifyRefundSucceeded } = await import('@/lib/payments/notify')
const { notifyBookingPlaced, notifyStatusChange } = await import('@/lib/booking/notify')
const { bookingFacts } = await import('@/lib/booking/facts')
const { buildBookingEmail } = await import('@/lib/booking/email-jobs')
const { deliverDueEmails, MAX_EMAIL_ATTEMPTS } = await import('@/lib/email/outbox')
const { loadBookableBusiness } = await import('@/lib/booking/public')
const { getBooking } = await import('@/lib/booking/dashboard')
const { bookingIdForToken } = await import('@/lib/booking/links')

const admin = adminClient()
const created: string[] = []
let staffId = ''
let customerId = ''
let customerEmail = ''
let seq = 0

/** A confirmed booking with a succeeded card deposit (optionally one that couldn't be applied). */
async function paidBooking(startIso: string, unappliedReason: string | null = null, snapshot?: Record<string, unknown>) {
  const start = new Date(startIso)
  const reference = `M${Math.random().toString(36).slice(2, 8).toUpperCase()}`
  const { data: id, error } = await admin.rpc('create_booking', {
    p: {
      business_id: SEED.businessId,
      reference,
      type: 'appointment',
      status: 'confirmed',
      customer_id: customerId,
      staff_id: staffId,
      starts_at: start.toISOString(),
      ends_at: new Date(start.getTime() + 3_600_000).toISOString(),
      local_date: startIso.slice(0, 10),
      payment_snapshot: snapshot ?? { method: 'card', depositCents: 2000, depositStatus: unappliedReason ? 'awaiting' : 'paid', paidCents: unappliedReason ? 0 : 2000 },
      audit: [],
    } as unknown as Json,
  })
  if (error) throw new Error(error.message)
  created.push(id as string)
  const intent = `pi_test_emails_${Date.now()}_${++seq}`
  const { data: dep, error: depError } = await admin.from('payments').insert({
    business_id: SEED.businessId, booking_id: id as string, provider: 'stripe', method: 'card', kind: 'deposit', amount_cents: 2000,
    status: 'succeeded', livemode: false, stripe_account_id: 'acct_test_emails', stripe_payment_intent_id: intent, unapplied_reason: unappliedReason,
  }).select('id').single()
  if (depError) throw new Error(depError.message)
  return { id: id as string, reference, depositId: dep.id, intent }
}

async function refund(depositId: string, intent: string, cents: number) {
  const { data: rowId, error } = await admin.rpc('reserve_refund', { p_payment_id: depositId, p_amount: cents, p_actor: 'owner' })
  if (error) throw new Error(error.message)
  const { error: settleError } = await admin.rpc('settle_refund', { p: { refund_row_id: rowId, payment_intent_id: intent, stripe_refund_id: `re_${rowId}`, amount_cents: cents, status: 'succeeded', livemode: false } as unknown as Json })
  if (settleError) throw new Error(settleError.message)
  return rowId as string
}

/** A booking's emails as `kind:recipient:state` (sent, queued: <why>, or given up: <why>), by kind */
async function logged(bookingId: string) {
  const { data } = await admin.from('notification_log').select('kind, recipient, sent_at, given_up_at, error').eq('booking_id', bookingId).order('kind')
  return (data ?? []).map((r) => `${r.kind}:${r.recipient}:${r.sent_at ? 'sent' : r.given_up_at ? `given up: ${r.error}` : `queued: ${r.error}`}`)
}

async function rows(bookingId: string) {
  const { data } = await admin.from('notification_log').select('*').eq('booking_id', bookingId).order('kind')
  return data ?? []
}

/** What the stubbed email service was asked to send about this booking (its reference, or to its customer) */
function sentAbout(reference: string): Sent[] {
  return mocks.send.mock.calls.map((c) => c[0]).filter((e) => e.text.includes(reference))
}

/** Time passes: the booking's queued emails are due for their next try */
async function due(bookingId: string) {
  await admin.from('notification_log').update({ next_attempt_at: new Date(Date.now() - 1000).toISOString() }).eq('booking_id', bookingId).is('sent_at', null).is('given_up_at', null)
}

/** The scheduled tick's email step */
const tick = () => deliverDueEmails(buildBookingEmail)

async function factsOf(bookingId: string, opts: { withLink?: boolean } = {}) {
  const business = (await loadBookableBusiness(SEED.businessId))!
  return bookingFacts(business, (await getBooking(admin, business.id, bookingId))!, opts)
}

beforeAll(async () => {
  const { data: staff } = await admin.from('staff').select('id').eq('business_id', SEED.businessId).order('sort').limit(1).single()
  staffId = staff!.id
  customerEmail = `emails.test.${Date.now()}@example.com`
  const { data: c, error } = await admin.from('customers').insert({ business_id: SEED.businessId, name: 'Emma Test', email: customerEmail }).select('id').single()
  if (error) throw error
  customerId = c.id
  // Emails other test files left due are not this file's to send
  await admin.from('notification_log').update({ given_up_at: new Date().toISOString(), error: 'test cleanup' }).is('sent_at', null).is('given_up_at', null)
})

beforeEach(() => {
  mocks.send.mockReset()
  mocks.send.mockImplementation(async () => ({ sent: true }))
  mocks.cards = false
})

afterAll(async () => {
  if (created.length) await admin.from('bookings').delete().in('id', created)
  await admin.from('customers').delete().eq('id', customerId)
})

describe('payment emails', () => {
  it('emails the customer once per refund, with the amount', async () => {
    const { id, depositId, intent } = await paidBooking('2032-06-01T17:00:00Z')
    const first = await refund(depositId, intent, 500)
    await notifyRefundSucceeded(first)
    await notifyRefundSucceeded(first)
    expect(mocks.send).toHaveBeenCalledTimes(1)
    expect(mocks.send.mock.calls[0][0]).toMatchObject({ to: customerEmail, subject: expect.stringMatching(/refunded \$5$/) })
    // A second refund of the same deposit is its own email
    await notifyRefundSucceeded(await refund(depositId, intent, 1500))
    expect(mocks.send).toHaveBeenCalledTimes(2)
    expect(await logged(id)).toEqual([`customer_refund:${customerEmail}:sent`, `customer_refund:${customerEmail}:sent`])
  })

  it('explains a payment that came back because the hold was lost', async () => {
    const { depositId, intent } = await paidBooking('2032-06-01T19:00:00Z', 'hold_lost')
    await notifyRefundSucceeded(await refund(depositId, intent, 2000))
    expect(mocks.send.mock.calls[0][0].subject).toMatch(/^Your payment to .+ was refunded$/)
    expect(mocks.send.mock.calls[0][0].text).toContain('was no longer held for you')
  })

  it('sends nothing for a refund that has not gone through', async () => {
    const { depositId } = await paidBooking('2032-06-02T17:00:00Z')
    const { data: pending } = await admin.rpc('reserve_refund', { p_payment_id: depositId, p_amount: 300, p_actor: 'owner' })
    await notifyRefundSucceeded(pending as string)
    expect(mocks.send).not.toHaveBeenCalled()
    // Not even queued: a pending refund is queued when a later settle sees it succeed
    expect(await logged((await admin.from('payments').select('booking_id').eq('id', depositId).single()).data!.booking_id)).toEqual([])
  })

  it('tells the customer and the owner, once, when a deposit is paid later', async () => {
    const { id, depositId } = await paidBooking('2032-06-02T19:00:00Z')
    await notifyDepositPaidLater({ businessId: SEED.businessId, bookingId: id, paymentId: depositId, amountCents: 2000 })
    await notifyDepositPaidLater({ businessId: SEED.businessId, bookingId: id, paymentId: depositId, amountCents: 2000 })
    expect(mocks.send).toHaveBeenCalledTimes(2)
    const kinds = await logged(id)
    expect(kinds).toHaveLength(2)
    expect(kinds[0]).toBe(`customer_deposit_paid:${customerEmail}:sent`)
    expect(kinds[1]).toMatch(/^owner_deposit_paid:.+@.+:sent$/)
  })

  it('sends the confirmation instead when the later payment confirmed the booking', async () => {
    const { id, depositId } = await paidBooking('2032-06-07T17:00:00Z')
    // What record_card_payment writes when a pending request confirms on payment
    await admin.from('bookings').update({ audit: [{ at: new Date().toISOString(), actor: 'system', action: 'payment_received', from: 'pending', to: 'confirmed', payment_id: depositId }] as unknown as NonNullable<Json> }).eq('id', id)
    await notifyDepositPaidLater({ businessId: SEED.businessId, bookingId: id, paymentId: depositId, amountCents: 2000 })
    await notifyDepositPaidLater({ businessId: SEED.businessId, bookingId: id, paymentId: depositId, amountCents: 2000 })
    const kinds = await logged(id)
    expect(kinds).toHaveLength(2)
    expect(kinds[0]).toMatch(/^owner_deposit_paid:.+@.+:sent$/)
    expect(kinds[1]).toBe(`status_confirmed:${customerEmail}:sent`)
    const toCustomer = mocks.send.mock.calls.map((c) => c[0]).find((e) => e.to === customerEmail)!
    expect(toCustomer.text).toContain('deposit was paid by card')
  })

  it('links every customer email to the booking, with a link that opens only that booking', async () => {
    const { id, depositId } = await paidBooking('2032-06-04T17:00:00Z')
    await notifyDepositPaidLater({ businessId: SEED.businessId, bookingId: id, paymentId: depositId, amountCents: 2000 })
    const customer = mocks.send.mock.calls.map((c) => c[0]).find((e) => e.to === customerEmail)!
    const token = customer.text.match(/\/booking\/([A-Za-z0-9_-]{43})/)?.[1]
    expect(token).toBeTruthy()
    expect(await bookingIdForToken(SEED.businessId, token!)).toBe(id)
    // Issued links are server-only, and never open another business's booking
    expect(await bookingIdForToken('00000000-0000-0000-0000-000000000000', token!)).toBeNull()
    const { data: visible } = await anonClient().from('booking_links').select('id').eq('booking_id', id)
    expect(visible ?? []).toEqual([])
    const { client } = await userClient(SEED.ownerEmail)
    const { data: member } = await client.from('booking_links').select('id').eq('booking_id', id)
    expect(member ?? []).toEqual([])
  })

  it('asks for a deposit still owed by card when the business takes cards, and only then', async () => {
    const { id } = await paidBooking('2032-06-04T19:00:00Z', null, { method: null, depositCents: 2000, depositStatus: 'awaiting', paidCents: 0 })
    expect((await factsOf(id)).deposit.payUrl).toBeNull()
    mocks.cards = true
    const facts = await factsOf(id)
    expect(facts.deposit).toMatchObject({ cents: 2000, payUrl: expect.stringMatching(/\/booking\/[A-Za-z0-9_-]{43}\/pay$/) })
    const token = facts.deposit.payUrl!.match(/\/booking\/([^/]+)\/pay$/)![1]
    expect(await bookingIdForToken(SEED.businessId, token)).toBe(id)
    expect(facts.manageUrl).toContain(`/booking/${token}`)
    // Owner-only emails issue no customer link
    const before = (await admin.from('booking_links').select('id').eq('booking_id', id)).data?.length
    await factsOf(id, { withLink: false })
    expect((await admin.from('booking_links').select('id').eq('booking_id', id)).data?.length).toBe(before)
  })

  it('tells the owner about a dispute once', async () => {
    const { id } = await paidBooking('2032-06-03T17:00:00Z')
    const dispute = { businessId: SEED.businessId, bookingId: id, disputeId: `dp_test_${Date.now()}`, amountCents: 2000, dueBy: '2032-06-10T23:59:59.000Z' }
    await notifyDisputeOpened(dispute)
    await notifyDisputeOpened(dispute)
    expect(mocks.send).toHaveBeenCalledTimes(1)
    expect(mocks.send.mock.calls[0][0].to).not.toBe(customerEmail)
    expect(mocks.send.mock.calls[0][0].subject).toBe('A customer disputed a $20 payment')
  })

  it('still sends money emails once the business is suspended or no longer takes bookings', async () => {
    const check = async (startIso: string, change: { status?: string; entitlements?: NonNullable<Json> }) => {
      const { id, depositId, intent } = await paidBooking(startIso)
      const { data: biz } = await admin.from('businesses').select('status, entitlements').eq('id', SEED.businessId).single()
      await admin.from('businesses').update(change).eq('id', SEED.businessId)
      try {
        mocks.send.mockClear()
        await notifyRefundSucceeded(await refund(depositId, intent, 500))
        await notifyDisputeOpened({ businessId: SEED.businessId, bookingId: id, disputeId: `dp_test_${Date.now()}`, amountCents: 1500, dueBy: '2032-06-10T23:59:59.000Z' })
        expect(mocks.send.mock.calls.map((c) => [c[0].to === customerEmail ? 'customer' : 'owner', c[0].subject])).toEqual([
          ['customer', expect.stringMatching(/refunded \$5$/)],
          ['owner', 'A customer disputed a $15 payment'],
        ])
        expect(await logged(id)).toEqual(expect.arrayContaining([expect.stringMatching(/^customer_refund:.+:sent$/), expect.stringMatching(/^owner_dispute:.+:sent$/)]))
      } finally {
        await admin.from('businesses').update({ status: biz!.status, entitlements: biz!.entitlements }).eq('id', SEED.businessId)
      }
    }
    await check('2032-07-23T17:00:00Z', { status: 'suspended' })
    await check('2032-07-23T19:00:00Z', { entitlements: { booking: false } })
  })
})

describe('email outbox', () => {
  const quiet = () => vi.spyOn(console, 'error').mockImplementation(() => {})

  it('sends an email that failed on the next tick, once', async () => {
    const { id, reference, depositId } = await paidBooking('2032-07-01T17:00:00Z')
    const log = quiet()
    // Resend down for a moment: the customer's email fails, the owner's goes out
    mocks.send.mockResolvedValueOnce({ sent: false })
    await expect(notifyDepositPaidLater({ businessId: SEED.businessId, bookingId: id, paymentId: depositId, amountCents: 2000 })).resolves.toBeUndefined()
    expect(await logged(id)).toEqual([`customer_deposit_paid:${customerEmail}:queued: not sent`, expect.stringMatching(/^owner_deposit_paid:.+:sent$/)])
    // Not due yet: the tick leaves it for its next try
    await tick()
    expect(sentAbout(reference)).toHaveLength(2)
    await due(id)
    expect(await tick()).toMatchObject({ sent: 1 })
    await due(id)
    await tick()
    log.mockRestore()
    expect(sentAbout(reference).map((e) => e.to)).toEqual([customerEmail, expect.any(String), customerEmail])
    expect((await logged(id)).every((k) => k.endsWith(':sent'))).toBe(true)
  })

  it('sends a paid booking\'s email when the request that held it failed while the webhook came in', async () => {
    // The pay page starts sending the confirmation; the webhook for the same payment arrives while
    // it is sending and finds it held; then the pay page's send fails
    const { id, reference } = await paidBooking('2032-07-01T19:00:00Z')
    let release!: () => void
    const held = new Promise<void>((resolve) => { release = resolve })
    mocks.send.mockImplementationOnce(async () => { await held; return { sent: false } })
    const log = quiet()
    const payPage = notifyBookingPlaced({ businessId: SEED.businessId, bookingId: id })
    await vi.waitFor(() => expect(mocks.send).toHaveBeenCalledTimes(1))
    await expect(notifyBookingPlaced({ businessId: SEED.businessId, bookingId: id, onFailure: 'throw' })).resolves.toBeUndefined()
    release()
    await payPage
    expect(await logged(id)).toEqual([`customer_placed:${customerEmail}:queued: not sent`, expect.stringMatching(/^owner_new_booking:.+:sent$/)])
    await due(id)
    await tick()
    log.mockRestore()
    expect((await logged(id)).every((k) => k.endsWith(':sent'))).toBe(true)
    expect(sentAbout(reference).filter((e) => e.to === customerEmail)).toHaveLength(2)
    expect(sentAbout(reference).filter((e) => e.to !== customerEmail)).toHaveLength(1)
  })

  it('sends once when two senders try at the same moment', async () => {
    const { id, reference } = await paidBooking('2032-07-02T17:00:00Z')
    const dispute = { businessId: SEED.businessId, bookingId: id, disputeId: `dp_race_${Date.now()}`, amountCents: 2000, dueBy: null }
    await Promise.all([notifyDisputeOpened(dispute), notifyDisputeOpened(dispute), notifyDisputeOpened({ ...dispute, onFailure: 'throw' })])
    await due(id)
    await tick()
    expect(sentAbout(reference)).toHaveLength(1)
  })

  it('takes over an email whose sender died mid-send, but not one being sent right now', async () => {
    const { id, reference } = await paidBooking('2032-07-02T19:00:00Z')
    const dispute = { businessId: SEED.businessId, bookingId: id, disputeId: `dp_claimed_${Date.now()}`, amountCents: 2000, dueBy: null }
    const claimed = (minutesAgo: number) => admin.from('notification_log').upsert({
      business_id: SEED.businessId, booking_id: id, kind: 'owner_dispute', idempotency_key: `owner_dispute:${id}:${dispute.disputeId}`,
      params: { amountCents: 2000, dueBy: null }, next_attempt_at: new Date(Date.now() - 60 * 60_000).toISOString(),
      claimed_at: new Date(Date.now() - minutesAgo * 60_000).toISOString(),
    }, { onConflict: 'idempotency_key' })
    // Claimed a moment ago: another request is sending it
    await claimed(1)
    await notifyDisputeOpened(dispute)
    await tick()
    expect(mocks.send).not.toHaveBeenCalled()
    // Claimed long ago and never finished (the function timed out): the tick sends it
    await claimed(20)
    await tick()
    expect(sentAbout(reference)).toHaveLength(1)
    expect(await logged(id)).toEqual([expect.stringMatching(/^owner_dispute:.+:sent$/)])
  })

  it('does not retry an email the email service refused for good', async () => {
    const { id } = await paidBooking('2032-07-03T17:00:00Z')
    const dispute = { businessId: SEED.businessId, bookingId: id, disputeId: `dp_refused_${Date.now()}`, amountCents: 2000, dueBy: null, onFailure: 'throw' as const }
    mocks.send.mockResolvedValueOnce({ sent: false, permanent: true })
    await expect(notifyDisputeOpened(dispute)).resolves.toBeUndefined()
    await notifyDisputeOpened(dispute)
    await due(id)
    await tick()
    expect(mocks.send).toHaveBeenCalledTimes(1)
    expect(await logged(id)).toEqual([expect.stringMatching(/^owner_dispute:.+:given up: refused$/)])
  })

  it('retries an email it could not build, and never fails the change it reports', async () => {
    const { id, reference } = await paidBooking('2032-07-03T19:00:00Z')
    const booking = (await getBooking(admin, SEED.businessId, id))!
    mocks.cards = 'throws'
    const log = quiet()
    // Even from a Stripe event: the email is queued, so there is nothing for the event to retry
    await expect(notifyStatusChange({ business: { id: SEED.businessId }, booking, kind: 'updated', occurrence: 1, status: 'confirmed', onFailure: 'throw' })).resolves.toBe(false)
    expect(await logged(id)).toEqual([`status_updated:null:queued: build: stripe_accounts read failed`])
    mocks.cards = false
    await due(id)
    await tick()
    log.mockRestore()
    expect(sentAbout(reference)).toHaveLength(1)
    expect(await logged(id)).toEqual([`status_updated:${customerEmail}:sent`])
  })

  it('fails a Stripe event when the email cannot be queued, and only logs it after a request', async () => {
    const missing = '00000000-0000-4000-8000-000000000000'
    const log = quiet()
    await expect(notifyBookingPlaced({ businessId: SEED.businessId, bookingId: missing, onFailure: 'throw' })).rejects.toThrow(/queue emails/)
    await expect(notifyBookingPlaced({ businessId: SEED.businessId, bookingId: missing })).resolves.toBeUndefined()
    expect(log).toHaveBeenCalledWith(expect.stringMatching(/^\[follow-up\]/), expect.stringMatching(/queue emails/))
    log.mockRestore()
    expect(mocks.send).not.toHaveBeenCalled()
  })

  it('drops a retry that is no longer true', async () => {
    const { id, reference } = await paidBooking('2032-07-04T17:00:00Z')
    const booking = (await getBooking(admin, SEED.businessId, id))!
    mocks.send.mockResolvedValueOnce({ sent: false })
    const log = quiet()
    await notifyStatusChange({ business: { id: SEED.businessId }, booking, kind: 'confirmed', occurrence: 1, status: 'confirmed' })
    // Canceled before the retry: "confirmed" is no longer news to send
    await admin.from('bookings').update({ status: 'canceled' }).eq('id', id)
    await due(id)
    expect(await tick()).toMatchObject({ sent: 0, skipped: 1 })
    log.mockRestore()
    expect(sentAbout(reference)).toHaveLength(1)
    expect(await logged(id)).toEqual([`status_confirmed:${customerEmail}:given up: skipped`])
  })

  it('drops a "deposit received" retry once the booking was canceled and refunded', async () => {
    const { id, reference, depositId, intent } = await paidBooking('2032-07-05T19:00:00Z')
    const log = quiet()
    mocks.send.mockResolvedValue({ sent: false })
    await notifyDepositPaidLater({ businessId: SEED.businessId, bookingId: id, paymentId: depositId, amountCents: 2000 })
    // Before the retry, the owner cancels and refunds the deposit in full
    await refund(depositId, intent, 2000)
    await admin.from('bookings').update({ status: 'canceled', payment_snapshot: { method: 'card', depositCents: 2000, depositStatus: 'refunded', paidCents: 2000 } }).eq('id', id)
    mocks.send.mockResolvedValue({ sent: true })
    await due(id)
    expect(await tick()).toMatchObject({ sent: 0, skipped: 2 })
    log.mockRestore()
    expect(sentAbout(reference)).toHaveLength(2)
    expect(await logged(id)).toEqual([`customer_deposit_paid:${customerEmail}:given up: skipped`, expect.stringMatching(/^owner_deposit_paid:.+:given up: skipped$/)])
  })

  it('claims no email once the tick is out of time, so none waits out a claim it never got to', async () => {
    const { id, reference } = await paidBooking('2032-07-24T17:00:00Z')
    const dispute = { businessId: SEED.businessId, bookingId: id, disputeId: `dp_late_${Date.now()}`, amountCents: 2000, dueBy: null }
    const log = quiet()
    mocks.send.mockResolvedValueOnce({ sent: false })
    await notifyDisputeOpened(dispute)
    log.mockRestore()
    await due(id)
    expect(await deliverDueEmails(buildBookingEmail, { deadline: new Date(Date.now() - 1) })).toEqual({ sent: 0, queued: 0, skipped: 0, busy: 0 })
    // Not claimed (a claim counts an attempt): the next run sends it at once
    const { data: row } = await admin.from('notification_log').select('attempts').eq('booking_id', id).single()
    expect(row!.attempts).toBe(1)
    expect(await tick()).toMatchObject({ sent: 1 })
    expect(sentAbout(reference)).toHaveLength(2)
  })

  it('gives up after the last attempt', async () => {
    const { id } = await paidBooking('2032-07-04T19:00:00Z')
    const dispute = { businessId: SEED.businessId, bookingId: id, disputeId: `dp_last_${Date.now()}`, amountCents: 2000, dueBy: null }
    const log = quiet()
    mocks.send.mockResolvedValue({ sent: false })
    await notifyDisputeOpened(dispute)
    await admin.from('notification_log').update({ attempts: MAX_EMAIL_ATTEMPTS - 1 }).eq('booking_id', id)
    await due(id)
    await tick()
    await due(id)
    await tick()
    expect(log).toHaveBeenCalledWith(expect.stringMatching(/giving up on owner_dispute/))
    log.mockRestore()
    expect(mocks.send).toHaveBeenCalledTimes(2)
    expect(await logged(id)).toEqual([expect.stringMatching(/^owner_dispute:.+:given up: not sent$/)])
  })

  it('never stores the customer\'s link, and a retried email carries one that still opens the booking', async () => {
    const { id, reference } = await paidBooking('2032-07-05T17:00:00Z')
    const token = `tok_${'x'.repeat(39)}`
    mocks.send.mockResolvedValueOnce({ sent: false })
    const log = quiet()
    await notifyBookingPlaced({ businessId: SEED.businessId, bookingId: id, token })
    // The first try used the customer's own link
    expect(sentAbout(reference).find((e) => e.to === customerEmail)!.text).toContain(`/booking/${token}`)
    expect(JSON.stringify(await rows(id))).not.toContain(token)
    await due(id)
    await tick()
    log.mockRestore()
    const retried = sentAbout(reference).filter((e) => e.to === customerEmail)[1]
    const issued = retried.text.match(/\/booking\/([A-Za-z0-9_-]{43})/)![1]
    expect(issued).not.toBe(token)
    expect(await bookingIdForToken(SEED.businessId, issued)).toBe(id)
  })
})

describe("the customer's language", () => {
  const speaks = (locale: string | null) => admin.from('customers').update({ locale }).eq('id', customerId)
  afterAll(() => speaks(null))
  const subjects = (reference: string) => Object.fromEntries(sentAbout(reference).map((e) => [e.to === customerEmail ? 'customer' : 'owner', e.subject]))

  it('writes every email to the customer in the language they booked in, whoever sends it', async () => {
    await speaks('es')
    const { id, reference, depositId, intent } = await paidBooking('2032-07-20T17:00:00Z')
    // A Stripe webhook confirms the card payment before the pay page loads: nothing tells it the
    // customer's language, and it doesn't need to
    await notifyBookingPlaced({ businessId: SEED.businessId, bookingId: id, onFailure: 'throw' })
    expect(subjects(reference)).toEqual({ customer: expect.stringMatching(/^Tienes cita con /), owner: expect.stringMatching(/^New booking: /) })

    mocks.send.mockClear()
    const booking = (await getBooking(admin, SEED.businessId, id))!
    expect(booking.customer.locale).toBe('es')
    await notifyStatusChange({ business: { id: SEED.businessId }, booking, kind: 'confirmed', occurrence: 1, status: 'confirmed' })
    await notifyRefundSucceeded(await refund(depositId, intent, 500))
    expect(sentAbout(reference).map((e) => e.subject)).toEqual([expect.stringMatching(/^Confirmada: /), expect.stringMatching(/ te reembolsó /)])
  })

  it('stores the language the customer books in, for a new customer and a returning one', async () => {
    const { upsertCustomer } = await import('@/lib/booking/customers')
    const booker = { channel: 'email' as const, destination: `emails.lang.${Date.now()}@example.com` }
    const languageOf = async (id: string) => (await admin.from('customers').select('locale').eq('id', id).single()).data!.locale
    const id = await upsertCustomer(admin, SEED.businessId, booker, 'Lucía', null, 'es')
    try {
      expect(await languageOf(id)).toBe('es')
      // Their next booking, made in English: the latest booking's language wins
      expect(await upsertCustomer(admin, SEED.businessId, booker, 'Lucía', null, 'en')).toBe(id)
      expect(await languageOf(id)).toBe('en')
    } finally {
      await admin.from('customers').delete().eq('id', id)
    }
  })

  it("keeps a retry in the customer's language, and uses the business's for a customer whose language was never stored", async () => {
    await speaks('es')
    const spanish = await paidBooking('2032-07-21T17:00:00Z')
    mocks.send.mockResolvedValueOnce({ sent: false })
    const log = vi.spyOn(console, 'error').mockImplementation(() => {})
    await notifyBookingPlaced({ businessId: SEED.businessId, bookingId: spanish.id })
    await due(spanish.id)
    await tick()
    log.mockRestore()
    expect(sentAbout(spanish.reference).filter((e) => e.to === customerEmail).map((e) => e.subject)).toEqual([expect.stringMatching(/^Tienes cita con /), expect.stringMatching(/^Tienes cita con /)])

    await speaks(null)
    const unknown = await paidBooking('2032-07-21T19:00:00Z')
    await notifyBookingPlaced({ businessId: SEED.businessId, bookingId: unknown.id })
    expect(subjects(unknown.reference).customer).toMatch(/^You’re booked with /)
  })
})
