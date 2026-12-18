import { beforeEach, describe, expect, it, vi } from 'vitest'
import { getEntitlements } from '@/lib/entitlements'
import { bookingSettingsSchema } from './settings'
import type { ManagedBooking } from './public'
import { refusalRecovery } from './manage'

/**
 * cancelMyBooking and rescheduleMyBooking, with the database and Stripe replaced: what they
 * refuse before changing anything, the order of change then money, and what a refund Stripe
 * won't take leaves behind.
 */
const calls: string[] = []
const mocks = vi.hoisted(() => ({
  business: null as unknown,
  booking: null as unknown,
  bookingId: 'b1' as string | null,
  change: vi.fn(),
  move: vi.fn(),
  pick: vi.fn(),
  refund: vi.fn(),
  target: vi.fn(),
  emails: vi.fn(),
  activity: vi.fn(),
}))

/** A business paying for itself; what a lock changes for its customers has its own case below */
const unlocked = { state: 'subscribed' as const, lapseAt: null, lockedAt: null, lastLockedAt: null, lockoutDays: null, lockTakesSiteDown: null }

vi.mock('@/lib/supabase/admin', () => ({ createAdminClient: () => ({}) }))
vi.mock('./public', () => ({
  loadCustomerBusiness: async () => mocks.business,
  loadBookableBusiness: async () => mocks.business,
  loadManagedBooking: async () => mocks.booking,
  getVerifiedBooker: async () => null,
}))
vi.mock('./links', () => ({ bookingIdForToken: async () => mocks.bookingId }))
vi.mock('./change', () => ({ changeBookingStatus: mocks.change, changeBookingTime: mocks.move }))
vi.mock('./move', () => ({
  loadMoveSetup: async () => ({ booking: { id: 'b1', durationMin: 60, bufferAfterMin: 10 }, own: { id: 's1' }, anyone: null }),
  pickMove: mocks.pick,
  moveTimes: async () => ({ days: [], bookings: [] }),
}))
vi.mock('@/lib/payments/checkout', () => ({ issueRefund: mocks.refund }))
vi.mock('@/lib/payments/owner-refund', () => ({ refundTargetIn: mocks.target }))
vi.mock('@/lib/payments/stripe', () => ({ getStripe: () => ({ config: { livemode: false } }) }))
vi.mock('./email-jobs', () => ({
  bookingEmailJob: (_b: string, id: string, kind: string, opts: { occurrence: number; params: unknown }) => ({ kind, key: `${kind}:${id}:${opts.occurrence}`, params: opts.params }),
  sendBookingEmails: mocks.emails,
}))
vi.mock('@/lib/activity', () => ({ recordActivity: mocks.activity }))
vi.mock('@/lib/cache', () => ({ expireBusiness: () => {} }))

const { cancelMyBooking, rescheduleMyBooking } = await import('./customer-actions')

const NOW = Date.now()
const hours = (h: number) => new Date(NOW + h * 3_600_000).toISOString()
const card = { depositId: 'dep1', paidCents: 2000, refundedCents: 0, pendingRefundCents: 0, refundableCents: 2000, disputeStatus: null }

function booking(overrides: Partial<ManagedBooking> = {}): ManagedBooking {
  return {
    id: 'b1', type: 'appointment', reference: 'K7P2QX', status: 'confirmed', startsAt: hours(72), endsAt: hours(73), staffId: 's1', staffName: null, customerId: 'c1',
    serviceName: 'Gel', options: [], lines: [], pricing: { totalCents: 6500, isEstimate: false } as ManagedBooking['pricing'],
    payment: { depositCents: 2000, depositStatus: 'paid', method: 'card', paidCents: 2000 } as ManagedBooking['payment'],
    card, holdExpiresAt: null, holdEnd: null, auditLength: 2, updatedAt: hours(-1), version: 7,
    ...overrides,
  }
}

const input = (overrides: Record<string, unknown> = {}) => ({ businessId: '22222222-2222-4222-8222-222222222222', key: { token: 'tok' }, expectedVersion: 7, refundCents: 2000, ...overrides })

beforeEach(() => {
  vi.clearAllMocks()
  calls.length = 0
  mocks.bookingId = 'b1'
  mocks.business = { id: '22222222-2222-4222-8222-222222222222', slug: 'test-nails', status: 'active', grants: getEntitlements('standard', null), bookingSettings: bookingSettingsSchema.parse({}), billing: unlocked }
  mocks.booking = booking()
  mocks.change.mockImplementation(async () => (calls.push('change'), { ok: true, version: 8 }))
  mocks.refund.mockImplementation(async () => (calls.push('refund'), 'succeeded'))
  mocks.target.mockResolvedValue({ card, accountId: 'acct_1', intentId: 'pi_1' })
  mocks.emails.mockImplementation(async () => (calls.push('emails'), new Map()))
  mocks.move.mockResolvedValue({ ok: true, version: 8 })
  mocks.pick.mockResolvedValue({ staffId: 's1', startsAt: hours(96), endsAt: hours(97), localDate: '2031-01-01' })
})

describe('cancelMyBooking', () => {
  it('cancels at the version shown, then refunds by the business’s rule, then emails both sides', async () => {
    const res = await cancelMyBooking(input())
    expect(res).toEqual({ ok: true, data: { refund: 'sent' } })
    expect(calls).toEqual(['change', 'refund', 'emails'])
    expect(mocks.change).toHaveBeenCalledWith(mocks.business, expect.objectContaining({ bookingId: 'b1', expectedStatus: 'confirmed', expectedVersion: 7, to: 'canceled', audit: expect.objectContaining({ actor: 'customer', actorId: 'c1', action: 'cancel' }) }))
    expect(mocks.refund).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ paymentId: 'dep1', amountCents: 2000, actor: 'customer', note: 'customer_canceled' }))
    const [jobs, hints] = mocks.emails.mock.calls[0]
    expect(jobs.map((j: { key: string }) => j.key)).toEqual(['customer_canceled_self:b1:3', 'owner_customer_canceled:b1:3'])
    expect(jobs[0].params).toEqual({ withdraw: false, late: false, refundCents: 2000, refund: 'sent', keptCardCents: 0, keptByHandCents: 0 })
    // The customer's own link goes into their email on the first try (never stored)
    expect(hints).toEqual({ token: 'tok' })
    expect(mocks.activity).toHaveBeenCalledWith(expect.any(String), { userId: null, email: null, via: 'customer' }, 'booking.customer_cancel', expect.objectContaining({ booking: 'K7P2QX', refund: 'sent' }))
  })

  it('refuses a booking that changed since the page showed it, before touching anything', async () => {
    expect(await cancelMyBooking(input({ expectedVersion: 6 }))).toMatchObject({ ok: false, error: 'changed' })
    // The rules now give another refund than the page promised (a payment, a new rule)
    expect(await cancelMyBooking(input({ refundCents: 1000 }))).toMatchObject({ ok: false, error: 'changed' })
    expect(mocks.change).not.toHaveBeenCalled()
    expect(mocks.refund).not.toHaveBeenCalled()
  })

  it('refuses after the window when the business blocks late cancels', async () => {
    mocks.booking = booking({ startsAt: hours(10), endsAt: hours(11) })
    expect(await cancelMyBooking(input())).toMatchObject({ ok: false, error: 'outside_window' })
    expect(mocks.change).not.toHaveBeenCalled()
  })

  it('cancels late with nothing refunded when the business allows it', async () => {
    mocks.business = { ...(mocks.business as object), bookingSettings: bookingSettingsSchema.parse({ lateCancel: 'allow' }) }
    mocks.booking = booking({ startsAt: hours(10), endsAt: hours(11) })
    expect(await cancelMyBooking(input({ refundCents: 0 }))).toEqual({ ok: true, data: { refund: null } })
    expect(mocks.refund).not.toHaveBeenCalled()
    expect(mocks.emails.mock.calls[0][0][1].params).toMatchObject({ late: true, refundCents: 0, keptCardCents: 2000 })
  })

  it('withdraws a request at any time with the whole card deposit back', async () => {
    mocks.booking = booking({ status: 'pending', startsAt: hours(2), endsAt: hours(3) })
    expect(await cancelMyBooking(input())).toEqual({ ok: true, data: { refund: 'sent' } })
    expect(mocks.change.mock.calls[0][1].audit).toMatchObject({ from: 'pending', note: 'withdrawn' })
    expect(mocks.refund.mock.calls[0][1]).toMatchObject({ amountCents: 2000, note: 'customer_withdrew' })
  })

  it('sends no refund when the change was refused', async () => {
    mocks.change.mockResolvedValue({ ok: false, refusal: 'changed' })
    expect(await cancelMyBooking(input())).toMatchObject({ ok: false, error: 'changed' })
    expect(mocks.refund).not.toHaveBeenCalled()
    expect(mocks.emails).not.toHaveBeenCalled()
  })

  it('keeps the booking canceled when Stripe won’t refund, and tells the business to', async () => {
    mocks.refund.mockRejectedValue(new Error('stripe down'))
    vi.spyOn(console, 'error').mockImplementation(() => {})
    expect(await cancelMyBooking(input())).toEqual({ ok: true, data: { refund: 'refund_failed' } })
    expect(mocks.emails.mock.calls[0][0][1].params).toMatchObject({ refund: 'refund_failed', refundCents: 2000 })
  })

  it('opens only a booking the key gives', async () => {
    mocks.bookingId = null
    expect(await cancelMyBooking(input())).toMatchObject({ ok: false, error: 'not_found' })
    // Signed in on /account, but no customer session on this device
    expect(await cancelMyBooking(input({ key: { reference: 'K7P2QX' } }))).toMatchObject({ ok: false, error: 'not_found' })
    expect(mocks.change).not.toHaveBeenCalled()
  })
})

describe('rescheduleMyBooking', () => {
  const moveInput = (overrides: Record<string, unknown> = {}) => ({ businessId: '22222222-2222-4222-8222-222222222222', key: { token: 'tok' }, expectedVersion: 7, start: hours(96), ...overrides })

  it('moves the visit as booked to a time that is open now, then emails both sides', async () => {
    const res = await rescheduleMyBooking(moveInput())
    expect(res).toEqual({ ok: true, data: { startsAt: hours(96) } })
    expect(mocks.move).toHaveBeenCalledWith(mocks.business, expect.objectContaining({
      bookingId: 'b1', expectedVersion: 7, staffId: 's1', startsAt: hours(96), endsAt: hours(97), localDate: '2031-01-01', bufferAfterMin: 10,
      audit: expect.objectContaining({ actor: 'customer', action: 'rescheduled', from: 'confirmed', to: 'confirmed', from_starts_at: hours(72), to_starts_at: hours(96) }),
    }))
    const [jobs] = mocks.emails.mock.calls[0]
    expect(jobs.map((j: { key: string }) => j.key)).toEqual(['customer_rescheduled:b1:3', 'owner_customer_rescheduled:b1:3'])
    expect(jobs[0].params).toEqual({ fromStartsAt: hours(72), startsAt: hours(96) })
    expect(mocks.change).not.toHaveBeenCalled()
  })

  it('refuses a stale page, a time no longer open, and a time someone took meanwhile', async () => {
    expect(await rescheduleMyBooking(moveInput({ expectedVersion: 6 }))).toMatchObject({ ok: false, error: 'changed' })
    mocks.pick.mockResolvedValueOnce(null)
    expect(await rescheduleMyBooking(moveInput())).toMatchObject({ ok: false, error: 'slot_taken' })
    expect(mocks.move).not.toHaveBeenCalled()
    mocks.move.mockResolvedValueOnce({ ok: false, refusal: 'slot_taken' })
    expect(await rescheduleMyBooking(moveInput())).toMatchObject({ ok: false, error: 'slot_taken' })
    expect(mocks.emails).not.toHaveBeenCalled()
  })

  it('moves only what the rules let the customer move', async () => {
    mocks.booking = booking({ type: 'preorder' })
    expect(await rescheduleMyBooking(moveInput())).toMatchObject({ ok: false, error: 'changed' })
    mocks.booking = booking({ startsAt: hours(10), endsAt: hours(11) })
    expect(await rescheduleMyBooking(moveInput())).toMatchObject({ ok: false, error: 'outside_window' })
    mocks.business = { ...(mocks.business as object), bookingSettings: bookingSettingsSchema.parse({ allowCustomerReschedule: false }) }
    mocks.booking = booking()
    expect(await rescheduleMyBooking(moveInput())).toMatchObject({ ok: false, error: 'changed' })
    expect(mocks.move).not.toHaveBeenCalled()
  })

  it('refuses with `paused`, not `changed`, while the business’s own account is locked', async () => {
    mocks.business = { ...(mocks.business as object), billing: { ...unlocked, lockedAt: '2026-12-15T09:00:00.000Z' } }
    mocks.booking = booking()
    // Not a refusal a refresh can fix, so the page must not send them round the same loop again
    expect(await rescheduleMyBooking(moveInput())).toMatchObject({ ok: false, error: 'paused' })
    expect(refusalRecovery('paused')).toBeNull()
    expect(mocks.move).not.toHaveBeenCalled()
  })
})
