import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Json } from '@/lib/db/types'
import type { Role } from '@/lib/rbac'
import { SEED, adminClient, cardDeposits, changeBookingSettings, mockRequireAccess, userIdByEmail } from './local'

/**
 * What a locked business (its subscription went unpaid) can and can't do, against the local stack:
 * customers can't book, order or pay a deposit by card; reminders and calendar feeds stop; the site
 * stays up unless the lock takes it down; the owner's dashboard turns read-only, except paying and
 * refunding; and emails about what already happened still go out. Paying unlocks everything at
 * once. The business is the seed's, restored at the end. Sending is stubbed.
 */
const mocks = vi.hoisted(() => ({
  role: 'owner' as Role,
  send: vi.fn(async () => ({ sent: true })),
}))
vi.mock('@/lib/supabase/admin', async () => {
  const { adminClient: local } = await import('./local')
  return { createAdminClient: () => local() }
})
vi.mock('@/lib/email/send', () => ({ sendEmail: mocks.send }))
// No Next.js runtime here: a cached read just reads
vi.mock('@/lib/cache', async (original) => ({ ...(await original<object>()), expireBusiness: () => {}, cachedRead: <T,>(fn: T) => fn }))
vi.mock('@/lib/auth/access', async () => {
  const { BUSINESS_COLUMNS, toBusiness } = await import('@/lib/businesses/model')
  const { mockRequireAccess: mock, adminClient: local } = await import('./local')
  // The business as the member's dashboard reads it (src/lib/auth/access.ts): what the plan grants, even while locked
  const business = async (id: string) => toBusiness((await local().from('businesses').select(BUSINESS_COLUMNS).eq('id', id).single()).data!)
  return { requireBusinessAccess: mock({ role: () => mocks.role, userId: () => ownerId, business }) }
})

const { loadBookableBusiness, loadCustomerBusiness, customerAllows } = await import('@/lib/booking/public')
const { customerRules } = await import('@/lib/booking/customer')
const { customerActionsFor } = await import('@/lib/booking/manage')
const { cancelMyBooking, rescheduleMyBooking } = await import('@/lib/booking/customer-actions')
const { cardTermsNow } = await import('@/lib/payments/deposit')
const { queueDueReminders } = await import('@/lib/booking/reminder-tick')
const { loadFeed } = await import('@/lib/calendar/data')
const { resolveTenant } = await import('@/lib/tenant/resolve')
const { transitionBooking } = await import('@/lib/booking/actions')
const { refundDeposit } = await import('@/lib/payments/actions')
const { startSubscriptionCheckout } = await import('@/lib/billing/actions')
const { saveBookingRules } = await import('@/lib/booking/actions')
const { deliverEmail } = await import('@/lib/email/outbox')
const { bookingEmailJob, buildBookingEmail, sendBookingEmails } = await import('@/lib/booking/email-jobs')
const { generateToken, hashToken } = await import('@/lib/tokens')

void mockRequireAccess
const admin = adminClient()
const BID = SEED.businessId
let ownerId = ''
let staffId = ''
let customerId = ''
const bookings: string[] = []
let before: { plan: string; entitlements: unknown } | null = null

const setLock = (locked: boolean, extra: Record<string, unknown> = {}) =>
  admin.from('business_billing').update({ locked_at: locked ? new Date().toISOString() : null, ...extra }).eq('business_id', BID)

async function book(startIso: string) {
  const start = new Date(startIso)
  const { data: id, error } = await admin.rpc('create_booking', {
    p: {
      business_id: BID, reference: `LK${Math.random().toString(36).slice(2, 7).toUpperCase()}`, type: 'appointment', status: 'confirmed', customer_id: customerId, staff_id: staffId,
      starts_at: start.toISOString(), ends_at: new Date(start.getTime() + 3_600_000).toISOString(), local_date: startIso.slice(0, 10),
      buffer_after_min: 0, audit: [], items_snapshot: [{ itemId: null, name: 'Lock Manicure', quantity: 1, options: [], notes: null }],
    } as unknown as Json,
  })
  if (error) throw new Error(error.message)
  bookings.push(id as string)
  return id as string
}

beforeAll(async () => {
  ownerId = (await userIdByEmail(SEED.ownerEmail))!
  staffId = (await admin.from('staff').select('id').eq('business_id', BID).eq('is_active', true).limit(1).single()).data!.id
  customerId = (await admin.from('customers').insert({ business_id: BID, name: 'Lock Customer', email: 'lock-customer@example.com' }).select('id').single()).data!.id
  await admin.from('calendar_feeds').delete().eq('business_id', BID)
  before = (await admin.from('businesses').select('plan, entitlements').eq('id', BID).single()).data
  // The seed business takes bookings and card deposits (standard-level entitlements)
  await admin.from('businesses').update({ plan: 'standard' }).eq('id', BID)
})

beforeEach(async () => {
  mocks.role = 'owner'
  mocks.send.mockClear()
  await setLock(false, { lockout_days: null, lock_takes_site_down: null })
  await admin.from('platform_settings').update({ lock_takes_site_down: false, billing_livemode: false }).eq('id', true)
})

afterAll(async () => {
  await setLock(false, { lockout_days: null, lock_takes_site_down: null })
  await admin.from('platform_settings').update({ lock_takes_site_down: false }).eq('id', true)
  if (before) await admin.from('businesses').update({ plan: before.plan }).eq('id', BID)
  if (bookings.length) await admin.from('bookings').delete().in('id', bookings)
  await admin.from('customers').delete().eq('id', customerId)
  await admin.from('calendar_feeds').delete().eq('business_id', BID)
})

describe('a locked business', () => {
  it('takes no bookings or orders from customers, and takes them again once unlocked', async () => {
    expect(await loadBookableBusiness(BID)).not.toBeNull()
    await setLock(true)
    expect(await loadBookableBusiness(BID)).toBeNull()
    await setLock(false)
    expect(await loadBookableBusiness(BID)).not.toBeNull()
  })

  it('takes no card deposits', async () => {
    const { data: kept } = await admin.from('stripe_accounts').select('*').eq('business_id', BID).eq('livemode', false)
    await admin.from('stripe_accounts').delete().eq('business_id', BID).eq('livemode', false)
    await admin.from('stripe_accounts').insert({ business_id: BID, livemode: false, account_id: 'acct_lock_test', charges_enabled: true })
    const restore = await changeBookingSettings(BID, cardDeposits(true))
    try {
      expect(await cardTermsNow(BID, false)).toEqual({ hold: null, later: null })
      await setLock(true)
      // Every purpose, a held booking's included, and with the reason a customer is shown
      expect(await cardTermsNow(BID, false)).toEqual({ hold: 'paused', later: 'paused' })
    } finally {
      await admin.from('stripe_accounts').delete().eq('account_id', 'acct_lock_test')
      if (kept?.length) await admin.from('stripe_accounts').insert(kept as never)
      await restore()
    }
  })

  it('sends no reminders, and sends them once it is unlocked', async () => {
    const start = '2033-05-09T18:00:00.000Z'
    const id = await book(start)
    const now = new Date(new Date(start).getTime() - 23 * 3_600_000)
    await setLock(true)
    await queueDueReminders({ now })
    expect((await admin.from('notification_log').select('kind').eq('booking_id', id)).data).toEqual([])
    // Unlocking marks its bookings again (a trigger), so the reminder isn't lost
    await setLock(false)
    await queueDueReminders({ now })
    expect((await admin.from('notification_log').select('kind').eq('booking_id', id)).data?.map((r) => r.kind)).toEqual(['reminder'])
  })

  it('shows no calendar feed', async () => {
    const token = generateToken()
    await admin.from('calendar_feeds').insert({ business_id: BID, token_hash: hashToken(token), staff_id: null })
    expect(await loadFeed(token)).not.toBeNull()
    await setLock(true)
    expect(await loadFeed(token)).toBeNull()
    await admin.from('calendar_feeds').delete().eq('token_hash', hashToken(token))
  })

  it('keeps its public site, unless the lock takes it down (the business’s own setting first, else the platform’s)', async () => {
    await setLock(true)
    expect((await resolveTenant('test-nails')).found).toBe(true)
    await admin.from('platform_settings').update({ lock_takes_site_down: true }).eq('id', true)
    expect((await resolveTenant('test-nails')).found).toBe(false)
    // The business's own setting wins over the platform's
    await setLock(true, { lock_takes_site_down: false })
    expect((await resolveTenant('test-nails')).found).toBe(true)
    await admin.from('platform_settings').update({ lock_takes_site_down: false }).eq('id', true)
    await setLock(true, { lock_takes_site_down: true })
    expect((await resolveTenant('test-nails')).found).toBe(false)
    // Paying unlocks everything at once
    await setLock(false)
    expect((await resolveTenant('test-nails')).found).toBe(true)
  })
})

describe('a locked business’s dashboard', () => {
  it('refuses owner actions, but not paying or refunding', async () => {
    const id = await book('2033-05-10T18:00:00.000Z')
    const { data: v } = await admin.from('bookings').select('version').eq('id', id).single()
    await setLock(true)
    expect(await transitionBooking({ businessId: BID, bookingId: id, action: 'cancel', expectedStatus: 'confirmed', expectedVersion: v!.version })).toMatchObject({ ok: false, error: 'locked' })
    expect(await saveBookingRules({ businessId: BID, rules: {} })).toMatchObject({ ok: false, error: 'locked' })
    // Refunding is allowed: it gets as far as finding there is nothing to refund
    expect(await refundDeposit({ businessId: BID, bookingId: id, amountCents: 100 })).not.toMatchObject({ error: 'locked' })
    // Paying is allowed: it gets past the lock (there is no Stripe in this test, so it stops there)
    expect(await startSubscriptionCheckout({ businessId: BID })).toMatchObject({ ok: false, error: 'billing_unavailable' })
    // Once paid, the same action works again
    await setLock(false)
    expect(await transitionBooking({ businessId: BID, bookingId: id, action: 'cancel', expectedStatus: 'confirmed', expectedVersion: v!.version })).toMatchObject({ ok: true })
  })

  it('shows a stranger nothing about the lock: who they are comes first', async () => {
    await setLock(true)
    mocks.role = 'support'
    expect(await transitionBooking({ businessId: BID, bookingId: crypto.randomUUID(), action: 'cancel', expectedStatus: 'confirmed', expectedVersion: 1 })).toMatchObject({ ok: false, error: 'forbidden' })
  })
})

describe('emails about what already happened', () => {
  it('still go out while the business is locked', async () => {
    const id = await book('2033-05-11T18:00:00.000Z')
    await setLock(true)
    const job = bookingEmailJob(BID, id, 'owner_new_booking')
    const sent = await sendBookingEmails([job])
    expect(sent.get(job.key)).toBe('sent')
    expect(mocks.send).toHaveBeenCalledTimes(1)
    // The same through a retry hours later
    await admin.from('notification_log').update({ sent_at: null, next_attempt_at: new Date(Date.now() - 1000).toISOString() }).eq('idempotency_key', job.key)
    expect(await deliverEmail(job.key, buildBookingEmail)).toBe('sent')
  })
})

/**
 * The other half of the lock: a business that stopped paying stops *selling*, but still honours
 * what it already took. Before this, every customer path went through the same gate as booking, so
 * a cancel link in a confirmation email answered "we couldn't find that" forever, and the manage
 * page kept offering the button that said it.
 */
describe('a locked business still honours the bookings it took', () => {
  // The manage link's own token, the key a customer has from their confirmation email (a reference
  // needs their sign-in, which needs a request)
  async function linked(startIso: string) {
    const id = await book(startIso)
    const token = generateToken()
    await admin.from('bookings').update({ manage_token_hash: hashToken(token) }).eq('id', id)
    const { version } = (await admin.from('bookings').select('version').eq('id', id).single()).data!
    return { id, key: { token }, version }
  }
  const statusOf = async (id: string) => (await admin.from('bookings').select('status').eq('id', id).single()).data!.status
  const business = async () => (await loadCustomerBusiness(BID))!

  it('opens an existing booking, while refusing to take a new one', async () => {
    await setLock(true)
    expect(await loadBookableBusiness(BID)).toBeNull()
    const locked = (await loadCustomerBusiness(BID))!
    expect(locked).not.toBeNull()
    // The account list stays open too, saying why nothing new can be booked
    expect(await customerAllows(locked, 'view')).toBeNull()
    expect(await customerAllows(locked, 'book')).toBe('paused')
  })

  it('offers cancel and not reschedule, the same answer on the page and from the server', async () => {
    const { key, version } = await linked('2033-06-02T18:00:00.000Z')
    await setLock(true)
    // What the manage page draws its buttons from
    const planned = customerActionsFor({ status: 'confirmed', type: 'appointment', startsAt: '2033-06-02T18:00:00.000Z', payment: { method: null, depositCents: 0, depositStatus: 'not_required', paidCents: 0 }, card: null }, customerRules(await business()))
    expect(planned.cancel.ok).toBe(true)
    expect(planned.reschedule).toEqual({ ok: false, reason: 'paused' })
    // And what the server says when they press it: not `not_found`, which a refresh would retry forever
    expect(await rescheduleMyBooking({ businessId: BID, key, expectedVersion: version, start: '2033-06-03T18:00:00.000Z' })).toMatchObject({ ok: false, error: 'paused' })
  })

  it('lets the customer cancel their own booking from the link in their email', async () => {
    const { id, key, version } = await linked('2033-06-03T18:00:00.000Z')
    await setLock(true)
    expect(await cancelMyBooking({ businessId: BID, key, expectedVersion: version, refundCents: 0 })).toMatchObject({ ok: true })
    expect(await statusOf(id)).toBe('canceled')
  })

  // The same rule for a plan that no longer includes booking (an operator moved the business to
  // Basic): what it took is still its customers' to see and cancel, but nothing new — no new time
  it('on a plan without booking, lets the customer see and cancel, and refuses a new time with not_offered', async () => {
    const { id, key, version } = await linked('2033-06-04T18:00:00.000Z')
    await admin.from('businesses').update({ plan: 'basic' }).eq('id', BID)
    try {
      expect(await loadBookableBusiness(BID)).toBeNull()
      const basic = (await loadCustomerBusiness(BID))!
      expect(await customerAllows(basic, 'view')).toBeNull()
      expect(customerRules(basic).access).toEqual({ cancel: null, reschedule: 'not_offered' })
      expect(await rescheduleMyBooking({ businessId: BID, key, expectedVersion: version, start: '2033-06-05T18:00:00.000Z' })).toMatchObject({ ok: false, error: 'not_offered' })
      expect(await cancelMyBooking({ businessId: BID, key, expectedVersion: version, refundCents: 0 })).toMatchObject({ ok: true })
      expect(await statusOf(id)).toBe('canceled')
    } finally {
      await admin.from('businesses').update({ plan: 'standard' }).eq('id', BID)
    }
  })
})
