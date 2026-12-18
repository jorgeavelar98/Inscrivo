import { describe, expect, it } from 'vitest'
import { computeAppointmentSlots, isSlotAvailable } from '@/lib/availability/appointments'
import { wallTimeOf } from '@/lib/time'
import type { OptionGroup } from '@/lib/catalog/schema'
import { bookingSettingsSchema } from './settings'
import { ALL_CARDS, CARD_MIN_CENTS, cardPayable } from '@/lib/payments/owed'
import {
  bookingReference,
  buildAvailabilityInput,
  isBookableAppointment,
  isHoldingTime,
  parseTstzRange,
  pickStaffForAny,
  planBooking,
  moveProviders,
  rescheduleAvailabilityInput,
  providersFor,
  shouldAskProvider,
  decideCollection,
  depositOptions,
  type AvailabilityContext,
  type RescheduleContext,
  type BookingBusyRow,
  type StaffRow,
} from './plan'

const TZ = 'America/Los_Angeles'
const NOW = new Date('2027-03-08T16:00:00Z') // Monday 08:00 PST
const TUESDAY = '2027-03-09'

const addOns: OptionGroup[] = [
  {
    id: 'len', name: 'Length', required: true, minSelect: 1, maxSelect: 1,
    options: [
      { id: 'short', label: 'Short', priceDeltaCents: 0, durationDeltaMin: 0 },
      { id: 'long', label: 'Long', priceDeltaCents: 1000, durationDeltaMin: 15 },
    ],
  },
  {
    id: 'extras', name: 'Extras', required: false, minSelect: 0, maxSelect: null,
    options: [{ id: 'art', label: 'Art', priceDeltaCents: 800, durationDeltaMin: 30 }],
  },
]

const item = {
  id: 'gel',
  name: 'Gel manicure',
  priceCents: 4500,
  priceType: 'fixed' as const,
  durationMin: 60,
  bufferAfterMin: 15,
  optionGroups: addOns,
  quantityConstraints: { increment: 1, min: 1, max: null },
  availableWeekdays: null,
  leadTimeMin: null,
  approvalMode: null,
  deposit: null,
}

const staff: StaffRow[] = [
  { id: 'tina', name: 'Tina', photo: null, bio: null, color: '#e11d48', sort: 0, isActive: true },
  { id: 'ana', name: 'Ana', photo: null, bio: null, color: '#2563eb', sort: 1, isActive: true },
  { id: 'gone', name: 'Former', photo: null, bio: null, color: '#000000', sort: 2, isActive: false },
  { id: 'nails-only', name: 'Pedicurist', photo: null, bio: null, color: '#16a34a', sort: 3, isActive: true },
]
const staffServices = [
  { staffId: 'tina', itemId: 'gel', priceCents: null, durationMin: null },
  { staffId: 'ana', itemId: 'gel', priceCents: 5000, durationMin: 90 },
  { staffId: 'gone', itemId: 'gel', priceCents: null, durationMin: null },
  { staffId: 'nails-only', itemId: 'pedi', priceCents: null, durationMin: null },
]

const settings = bookingSettingsSchema.parse({ slotIntervalMin: 30, minNoticeMin: 0, maxDaysAhead: 30 })

function booking(overrides: Partial<BookingBusyRow>): BookingBusyRow {
  return {
    staffId: 'tina', type: 'appointment', status: 'confirmed',
    blockedFrom: '2027-03-09T17:00:00.000Z', blockedTo: '2027-03-09T18:15:00.000Z',
    holdExpiresAt: null, localDate: TUESDAY,
    ...overrides,
  }
}

function ctx(overrides: Partial<AvailabilityContext> = {}): AvailabilityContext {
  return {
    timezone: TZ,
    now: NOW,
    from: TUESDAY,
    to: TUESDAY,
    settings,
    item,
    selections: { len: ['short'] },
    providers: providersFor('gel', staff, staffServices),
    schedules: [1, 2, 3, 4, 5, 6].map((weekday) => ({ staffId: null, weekday, start: '09:00:00', end: '18:00:00' })),
    timeOff: [],
    bookings: [],
    ...overrides,
  }
}

const times = (c: AvailabilityContext) => computeAppointmentSlots(buildAvailabilityInput(c)).flatMap((d) => d.slots.map((s) => wallTimeOf(new Date(s.start), TZ)))

describe('providersFor / shouldAskProvider', () => {
  it('lists only active staff who offer the item, in order, with overrides', () => {
    const providers = providersFor('gel', staff, staffServices)
    expect(providers.map((p) => p.id)).toEqual(['tina', 'ana'])
    expect(providers[0].override).toBeNull()
    expect(providers[1].override).toEqual({ priceCents: 5000, durationMin: 90 })
  })

  it('skips the provider step for a solo provider', () => {
    expect(shouldAskProvider(providersFor('pedi', staff, staffServices))).toBe(false)
    expect(shouldAskProvider(providersFor('gel', staff, staffServices))).toBe(true)
  })

  it('an appointment item is bookable only with a duration and a provider', () => {
    const base = { bookingMode: 'appointment' as const, isActive: true, archivedAt: null, durationMin: 60 }
    expect(isBookableAppointment(base, true)).toBe(true)
    expect(isBookableAppointment(base, false)).toBe(false)
    expect(isBookableAppointment({ ...base, bookingMode: 'quote_request' }, true)).toBe(false)
    expect(isBookableAppointment({ ...base, durationMin: null }, true)).toBe(false)
    expect(isBookableAppointment({ ...base, archivedAt: '2027-01-01' }, true)).toBe(false)
  })
})

describe('rescheduleAvailabilityInput', () => {
  // Tina's 9:00 visit, 70 minutes plus 5 of buffer, as booked (the catalog says 60 + 15 today)
  const own = booking({ id: 'me', blockedFrom: '2027-03-09T17:00:00.000Z', blockedTo: '2027-03-09T18:15:00.000Z' })
  const moving = (overrides: Partial<RescheduleContext> = {}): RescheduleContext => {
    const { timezone, now, from, to, settings: rules, schedules, timeOff } = ctx()
    return { timezone, now, from, to, settings: rules, schedules, timeOff, booking: { id: 'me', durationMin: 70, bufferAfterMin: 5 }, item: { availableWeekdays: null, leadTimeMin: null }, providers: [{ id: 'tina' }], bookings: [own], ...overrides }
  }
  const moveTimes = (c: RescheduleContext) => computeAppointmentSlots(rescheduleAvailabilityInput(c)).flatMap((d) => d.slots.map((s) => wallTimeOf(new Date(s.start), TZ)))

  it('keeps the visit as booked, not as the catalog has it now', () => {
    const input = rescheduleAvailabilityInput(moving())
    expect(input.staff).toEqual([{ id: 'tina', hours: [], durationMin: 70 }])
    expect(input.bufferAfterMin).toBe(5)
  })

  it('leaves the booking\'s own time free, so it can move by a little', () => {
    expect(moveTimes(moving())[0]).toBe('09:00')
    expect(moveTimes(moving())).toContain('09:30')
  })

  it('is still blocked by the other bookings, and by a full day without counting itself', () => {
    const other = booking({ id: 'other', blockedFrom: '2027-03-09T19:00:00.000Z', blockedTo: '2027-03-09T20:00:00.000Z' })
    const t = moveTimes(moving({ bookings: [own, other] }))
    expect(t).not.toContain('11:00')
    expect(t).toContain('12:00')
    // A cap of 2 with itself and one other: the day still has its place
    expect(moveTimes(moving({ bookings: [own, other], settings: { ...settings, dailyCap: 2 } })).length).toBeGreaterThan(0)
    // A cap of 1 already taken by someone else: full
    expect(moveTimes(moving({ bookings: [own, other], settings: { ...settings, dailyCap: 1 } }))).toEqual([])
  })

  it('follows the service\'s days and the business\'s notice', () => {
    expect(moveTimes(moving({ item: { availableWeekdays: [3], leadTimeMin: null } }))).toEqual([])
    expect(moveTimes(moving({ now: new Date('2027-03-09T19:10:00Z') }))[0]).toBe('11:30')
  })

  it('offers everyone who does the service for "any"', () => {
    const input = rescheduleAvailabilityInput(moving({ providers: [{ id: 'tina' }, { id: 'ana' }] }))
    expect(input.staff.map((s) => [s.id, s.durationMin])).toEqual([['tina', 70], ['ana', 70]])
  })
})

describe('buildAvailabilityInput', () => {
  it('adds add-on time and the buffer to every staff member', () => {
    const input = buildAvailabilityInput(ctx({ selections: { len: ['long'], extras: ['art'] } }))
    expect(input.staff).toEqual([
      { id: 'tina', hours: [], durationMin: 105 },
      { id: 'ana', hours: [], durationMin: 135 },
    ])
    expect(input.bufferAfterMin).toBe(15)
    expect(input.businessHours[0]).toEqual({ weekday: 1, start: '09:00', end: '18:00' })
  })

  it('a booking blocks its staff member, buffer included, and leaves "any" with the other', () => {
    const c = ctx({ bookings: [booking({})] })
    const slots = computeAppointmentSlots(buildAvailabilityInput(c))[0].slots
    const at9 = slots.find((s) => wallTimeOf(new Date(s.start), TZ) === '09:00')!
    expect(at9.staffIds).toEqual(['ana'])
    const at1015 = slots.find((s) => wallTimeOf(new Date(s.start), TZ) === '10:30')!
    expect(at1015.staffIds).toEqual(['tina', 'ana'])
  })

  it('expired holds and canceled bookings free the time; live holds keep it', () => {
    const chosen = { providers: providersFor('gel', staff, staffServices).slice(0, 1) }
    expect(times(ctx({ ...chosen, bookings: [booking({ status: 'canceled' })] }))[0]).toBe('09:00')
    expect(times(ctx({ ...chosen, bookings: [booking({ status: 'awaiting_payment', holdExpiresAt: '2027-03-08T15:59:00Z' })] }))[0]).toBe('09:00')
    expect(times(ctx({ ...chosen, bookings: [booking({ status: 'awaiting_payment', holdExpiresAt: '2027-03-08T16:10:00Z' })] }))[0]).toBe('10:30')
  })

  it('staff time off blocks only that person; business closures block everyone', () => {
    const allTuesday = { startsAt: '2027-03-09T08:00:00Z', endsAt: '2027-03-10T08:00:00Z' }
    const off = computeAppointmentSlots(buildAvailabilityInput(ctx({ timeOff: [{ staffId: 'tina', ...allTuesday }] })))[0].slots
    expect(off.every((s) => s.staffIds.join() === 'ana')).toBe(true)
    expect(times(ctx({ timeOff: [{ staffId: null, ...allTuesday }] }))).toEqual([])
  })

  it('ignores rows for staff outside the chosen providers', () => {
    const input = buildAvailabilityInput(ctx({
      providers: providersFor('gel', staff, staffServices).slice(1),
      bookings: [booking({ staffId: 'tina' })],
      timeOff: [{ staffId: 'tina', startsAt: '2027-03-09T08:00:00Z', endsAt: '2027-03-10T08:00:00Z' }],
    }))
    expect(input.busy).toEqual([])
  })

  it('uses staff schedules (multi-window days) inside business hours', () => {
    const schedules = [
      { staffId: null, weekday: 2, start: '09:00:00', end: '18:00:00' },
      { staffId: 'tina', weekday: 2, start: '09:00:00', end: '11:00:00' },
      { staffId: 'tina', weekday: 2, start: '15:00:00', end: '20:00:00' },
    ]
    const providers = providersFor('gel', staff, staffServices).slice(0, 1)
    expect(times(ctx({ schedules, providers, settings: { ...settings, slotIntervalMin: 60 } }))).toEqual(['09:00', '15:00', '16:00'])
  })

  it('counts the daily cap like create_booking (completed counts, other types and dead holds do not)', () => {
    const capped = { ...settings, dailyCap: 2 }
    const bookings = [
      booking({ status: 'completed', staffId: 'ana', blockedFrom: '2027-03-09T23:00:00Z', blockedTo: '2027-03-10T00:00:00Z' }),
      booking({ type: 'preorder', staffId: null }),
      booking({ status: 'awaiting_payment', holdExpiresAt: '2027-03-08T15:00:00Z' }),
      booking({ status: 'declined' }),
    ]
    expect(buildAvailabilityInput(ctx({ settings: capped, bookings })).dailyCounts).toEqual({ [TUESDAY]: 1 })
    expect(times(ctx({ settings: capped, bookings: [...bookings, booking({})] }))).toEqual([])
  })

  it('applies notice, horizon and the per-service lead time', () => {
    const now = new Date('2027-03-09T18:10:00Z') // Tue 10:10
    expect(times(ctx({ now, settings: { ...settings, minNoticeMin: 120 } }))[0]).toBe('12:30')
    expect(times(ctx({ now, item: { ...item, leadTimeMin: 300 } }))[0]).toBe('15:30')
    const far = buildAvailabilityInput(ctx({ from: '2027-03-09', to: '2027-05-01', settings: { ...settings, maxDaysAhead: 3 } }))
    expect(computeAppointmentSlots(far).map((d) => d.date)).toEqual(['2027-03-09', '2027-03-10', '2027-03-11'])
  })

  it('re-checks one start for the chosen staff member before insert', () => {
    const input = buildAvailabilityInput(ctx({ bookings: [booking({})] }))
    expect(isSlotAvailable(input, '2027-03-09T17:00:00.000Z', 'tina')).toBe(false)
    expect(isSlotAvailable(input, '2027-03-09T17:00:00.000Z', 'ana')).toBe(true)
  })

  it('DST: a Sunday-open business on the spring-forward day shifts to PDT', () => {
    const schedules = [0, 1].map((weekday) => ({ staffId: null, weekday, start: '09:00', end: '12:00' }))
    const days = computeAppointmentSlots(buildAvailabilityInput(ctx({ schedules, now: new Date('2027-03-12T16:00:00Z'), from: '2027-03-13', to: '2027-03-15' })))
    expect(days.map((d) => d.slots[0]?.start ?? null)).toEqual([null, '2027-03-14T16:00:00.000Z', '2027-03-15T16:00:00.000Z'])
  })
})

describe('pickStaffForAny', () => {
  it('chooses the least busy free provider that day, keeping order on ties', () => {
    expect(pickStaffForAny(['tina', 'ana'], [], TUESDAY, NOW)).toBe('tina')
    expect(pickStaffForAny(['tina', 'ana'], [booking({})], TUESDAY, NOW)).toBe('ana')
    expect(pickStaffForAny(['tina', 'ana'], [booking({ localDate: '2027-03-10' })], TUESDAY, NOW)).toBe('tina')
    expect(pickStaffForAny(['tina', 'ana'], [booking({ status: 'canceled' })], TUESDAY, NOW)).toBe('tina')
    expect(pickStaffForAny([], [], TUESDAY, NOW)).toBeNull()
  })
})

describe('planBooking', () => {
  const base = { item, selections: { len: ['long'] }, provider: null, settings, cardAvailable: false }

  it('rejects missing required add-ons', () => {
    const result = planBooking({ ...base, selections: {} })
    expect(result).toEqual({ ok: false, problems: [{ groupId: 'len', code: 'required' }] })
  })

  it('confirms right away with no deposit and auto approval', () => {
    const result = planBooking(base)
    if (!result.ok) throw new Error('expected ok')
    expect(result.plan.status).toBe('confirmed')
    expect(result.plan.pricing.totalCents).toBe(5500)
    expect(result.plan.pricing.durationMin).toBe(75)
    expect(result.plan.deposit).toEqual({ cents: 0, collection: 'none', methods: [], options: [] })
    expect(result.plan.payment.depositStatus).toBe('not_required')
  })

  it('uses the provider override for price and time', () => {
    const result = planBooking({ ...base, provider: { override: { priceCents: 5000, durationMin: 90 } } })
    if (!result.ok) throw new Error('expected ok')
    expect(result.plan.pricing.totalCents).toBe(6000)
    expect(result.plan.pricing.durationMin).toBe(105)
  })

  it('the item approval mode wins over the business setting', () => {
    const manual = { ...settings, approval: 'manual' as const }
    const byBusiness = planBooking({ ...base, settings: manual })
    expect(byBusiness.ok && byBusiness.plan.status).toBe('pending')
    const r = planBooking({ ...base, settings: manual, item: { ...item, approvalMode: 'auto' } })
    expect(r.ok && r.plan.status).toBe('confirmed')
  })

  it('manual deposit methods: pending until the owner marks the deposit received', () => {
    const s = bookingSettingsSchema.parse({
      deposit: { type: 'fixed', value: 2000 },
      payments: { zelle: { enabled: true, handle: 'pay@example.com', instructions: '' }, cash: { enabled: true, handle: '', instructions: '' } },
    })
    const r = planBooking({ ...base, settings: s })
    if (!r.ok) throw new Error('expected ok')
    expect(r.plan.status).toBe('pending')
    expect(r.plan.requiresApproval).toBe(true)
    expect(r.plan.deposit).toEqual({ cents: 2000, collection: 'manual', methods: ['zelle', 'cash'], options: ['manual'] })
    // Paid later by card, it confirms on its own (the business confirms automatically)
    expect(r.plan.payment).toEqual({ method: null, depositCents: 2000, depositStatus: 'awaiting', paidCents: 0, statusAfterPayment: 'confirmed' })
  })

  it('a deposit with no way to pay online: pending, collected later', () => {
    const s = bookingSettingsSchema.parse({ deposit: { type: 'percent', value: 50 } })
    const r = planBooking({ ...base, settings: s })
    if (!r.ok) throw new Error('expected ok')
    expect(r.plan.deposit).toEqual({ cents: 2750, collection: 'later', methods: [], options: [] })
    expect(r.plan.status).toBe('pending')
  })

  it('card deposits hold the slot, but only once cards are available', () => {
    const s = bookingSettingsSchema.parse({ deposit: { type: 'fixed', value: 1000 }, payments: { card: true } })
    const before = planBooking({ ...base, settings: s })
    expect(before.ok && before.plan.deposit.collection).toBe('later')
    const after = planBooking({ ...base, settings: s, cardAvailable: true })
    expect(after.ok && after.plan.status).toBe('awaiting_payment')
    expect(after.ok && after.plan.payment).toMatchObject({ method: 'card', statusAfterPayment: 'confirmed' })
    expect(after.ok && after.plan.deposit.options).toEqual(['card'])
  })

  it('never offers card for a deposit Stripe can\'t charge: manual methods, or the business collects it', () => {
    // A 40¢ deposit (10% of a $4 item): below Stripe's minimum
    const cardOnly = bookingSettingsSchema.parse({ deposit: { type: 'fixed', value: 40 }, payments: { card: true } })
    const later = planBooking({ ...base, settings: cardOnly, cardAvailable: true, choice: 'card' })
    expect(later.ok && later.plan.deposit).toMatchObject({ cents: 40, collection: 'later', options: [] })
    expect(later.ok && later.plan.status).toBe('pending')
    const both = bookingSettingsSchema.parse({ deposit: { type: 'fixed', value: 40 }, payments: { card: true, zelle: { enabled: true, handle: 'pay@example.com', instructions: '' } } })
    const manual = planBooking({ ...base, settings: both, cardAvailable: true, choice: 'card' })
    expect(manual.ok && manual.plan.deposit).toMatchObject({ collection: 'manual', options: ['manual'] })
  })

  it('offers card exactly where the pay page would take it', () => {
    const s = bookingSettingsSchema.parse({ payments: { card: true } })
    for (const cents of [1, CARD_MIN_CENTS - 1, CARD_MIN_CENTS, CARD_MIN_CENTS + 1, 2000]) {
      const offered = depositOptions(s, true, cents).includes('card')
      const plan = decideCollection({ depositCents: cents, approval: false, settings: s, cardAvailable: true })
      const owed = cardPayable({ status: plan.status, payment: plan.payment, endsAt: null, isEstimate: false }, ALL_CARDS)
      expect(owed !== null).toBe(offered)
    }
  })

  it('a paid card hold waits for the business when it approves bookings', () => {
    const s = bookingSettingsSchema.parse({ deposit: { type: 'fixed', value: 1000 }, payments: { card: true }, approval: 'manual' })
    const r = planBooking({ ...base, settings: s, cardAvailable: true })
    expect(r.ok && r.plan.status).toBe('awaiting_payment')
    expect(r.ok && r.plan.payment.statusAfterPayment).toBe('pending')
  })

  it('lets the customer choose card or a manual method when both are offered', () => {
    const s = bookingSettingsSchema.parse({
      deposit: { type: 'fixed', value: 1000 },
      payments: { card: true, zelle: { enabled: true, handle: 'pay@example.com', instructions: '' } },
    })
    const card = planBooking({ ...base, settings: s, cardAvailable: true, choice: 'card' })
    expect(card.ok && card.plan.deposit).toMatchObject({ collection: 'card', options: ['card', 'manual'], methods: [] })
    const manual = planBooking({ ...base, settings: s, cardAvailable: true, choice: 'manual' })
    expect(manual.ok && manual.plan.deposit).toMatchObject({ collection: 'manual', methods: ['zelle'] })
    expect(manual.ok && manual.plan.status).toBe('pending')
    expect(manual.ok && manual.plan.payment.statusAfterPayment).toBe('confirmed')
    // No pick yet: card first
    const none = planBooking({ ...base, settings: s, cardAvailable: true })
    expect(none.ok && none.plan.deposit.collection).toBe('card')
  })

  it('a manual pick still records where a later card payment takes the booking', () => {
    const s = bookingSettingsSchema.parse({
      deposit: { type: 'fixed', value: 1000 },
      approval: 'manual',
      payments: { card: true, zelle: { enabled: true, handle: 'pay@example.com', instructions: '' } },
    })
    const r = planBooking({ ...base, settings: s, cardAvailable: true, choice: 'manual' })
    // The business approves bookings itself: paying never confirms on its own
    expect(r.ok && r.plan.payment.statusAfterPayment).toBe('pending')
    const free = planBooking({ ...base, settings: bookingSettingsSchema.parse({ approval: 'manual' }) })
    expect(free.ok && free.plan.payment.statusAfterPayment).toBeUndefined()
  })

  it('falls back when the pick is not offered', () => {
    const s = bookingSettingsSchema.parse({
      deposit: { type: 'fixed', value: 1000 },
      payments: { card: true, zelle: { enabled: true, handle: 'pay@example.com', instructions: '' } },
    })
    // Stripe not ready: card is not offered, so the pick can't be honored
    const r = planBooking({ ...base, settings: s, cardAvailable: false, choice: 'card' })
    expect(r.ok && r.plan.deposit).toMatchObject({ collection: 'manual', options: ['manual'] })
  })

  it('the item deposit rule wins over the business rule', () => {
    const s = bookingSettingsSchema.parse({ deposit: { type: 'fixed', value: 1000 } })
    const r = planBooking({ ...base, settings: s, item: { ...item, deposit: { type: 'none', value: 0 } } })
    expect(r.ok && r.plan.deposit.cents).toBe(0)
  })
})

describe('helpers', () => {
  it('parses Postgres tstzrange text', () => {
    expect(parseTstzRange('["2027-03-09 17:00:00+00","2027-03-09 18:15:00+00")')).toEqual({ from: '2027-03-09T17:00:00.000Z', to: '2027-03-09T18:15:00.000Z' })
    expect(parseTstzRange('[2027-03-09T17:00:00+00:00,2027-03-09T18:15:00+00:00)')).toEqual({ from: '2027-03-09T17:00:00.000Z', to: '2027-03-09T18:15:00.000Z' })
    expect(parseTstzRange(null)).toBeNull()
    expect(parseTstzRange('empty')).toBeNull()
  })

  it('holds count only until they expire', () => {
    expect(isHoldingTime({ status: 'awaiting_payment', holdExpiresAt: '2027-03-08T16:00:00Z' }, NOW)).toBe(true)
    expect(isHoldingTime({ status: 'awaiting_payment', holdExpiresAt: '2027-03-08T15:59:59Z' }, NOW)).toBe(false)
    expect(isHoldingTime({ status: 'completed', holdExpiresAt: null }, NOW)).toBe(false)
  })

  it('makes short, unambiguous references', () => {
    let i = 0
    const ref = bookingReference(() => [0, 0.99, 0.5, 0.25, 0.75, 0.1][i++])
    expect(ref).toMatch(/^[A-HJ-NP-Z2-9]{6}$/)
    expect(bookingReference(() => 0.999999)).toBe('999999')
  })
})

describe('moveProviders', () => {
  const staff = (id: string, isActive = true) => ({ id, name: id, photo: null, bio: null, color: '#000', sort: 0, isActive })
  it('keeps the booking with its provider, and offers anyone else who does the service', () => {
    expect(moveProviders({ staff: [staff('a'), staff('b')], offering: [{ id: 'a' }, { id: 'b' }], staffId: 'a' })).toEqual({ own: staff('a'), anyone: ['a', 'b'] })
  })
  it('offers no choice when the provider is the only one', () => {
    expect(moveProviders({ staff: [staff('a')], offering: [{ id: 'a' }], staffId: 'a' })).toEqual({ own: staff('a'), anyone: null })
  })
  it('moves to anyone once the provider left, and nowhere when nobody offers it', () => {
    expect(moveProviders({ staff: [staff('a', false), staff('b')], offering: [{ id: 'b' }], staffId: 'a' })).toEqual({ own: null, anyone: ['b'] })
    expect(moveProviders({ staff: [staff('a', false)], offering: [], staffId: 'a' })).toEqual({ own: null, anyone: null })
  })
  it('keeps a provider who stopped offering the service, with the visit as booked', () => {
    expect(moveProviders({ staff: [staff('a'), staff('b')], offering: [{ id: 'b' }], staffId: 'a' })).toEqual({ own: staff('a'), anyone: ['b'] })
  })
})

