import { describe, expect, it } from 'vitest'
import { computeAppointmentSlots, isSlotAvailable, type AppointmentAvailabilityInput, type WeeklyHoursRow } from './appointments'
import { wallTimeOf } from '@/lib/time'

const TZ = 'America/Los_Angeles'
// Monday 2027-03-08, 08:00 PST
const MONDAY_8AM = new Date('2027-03-08T16:00:00Z')
const TUESDAY = '2027-03-09'

const monToSat9to5: WeeklyHoursRow[] = [1, 2, 3, 4, 5, 6].map((weekday) => ({ weekday, start: '09:00', end: '17:00' }))

function input(overrides: Partial<AppointmentAvailabilityInput> = {}): AppointmentAvailabilityInput {
  return {
    timezone: TZ,
    now: MONDAY_8AM,
    from: TUESDAY,
    to: TUESDAY,
    rules: { slotIntervalMin: 30, minNoticeMin: 0, maxDaysAhead: 30, dailyCap: null },
    serviceWeekdays: null,
    serviceLeadTimeMin: null,
    bufferAfterMin: 0,
    businessHours: monToSat9to5,
    staff: [{ id: 'a', hours: [], durationMin: 60 }],
    busy: [],
    ...overrides,
  }
}

function wallTimes(result: ReturnType<typeof computeAppointmentSlots>, tz = TZ): string[] {
  return result.flatMap((d) => d.slots.map((s) => wallTimeOf(new Date(s.start), tz)))
}

describe('computeAppointmentSlots', () => {
  it('offers every start where the visit fits the working day', () => {
    const times = wallTimes(computeAppointmentSlots(input()))
    expect(times[0]).toBe('09:00')
    expect(times.at(-1)).toBe('16:00')
    expect(times).toHaveLength(15)
  })

  it('returns instants in UTC and the visit end', () => {
    const [slot] = computeAppointmentSlots(input())[0].slots
    expect(slot.start).toBe('2027-03-09T17:00:00.000Z')
    expect(slot.end).toBe('2027-03-09T18:00:00.000Z')
  })

  it('requires the buffer to fit before closing', () => {
    const times = wallTimes(computeAppointmentSlots(input({ bufferAfterMin: 15 })))
    expect(times.at(-1)).toBe('15:30')
  })

  it('uses the add-on inclusive duration', () => {
    const times = wallTimes(computeAppointmentSlots(input({ staff: [{ id: 'a', hours: [], durationMin: 90 }] })))
    expect(times.at(-1)).toBe('15:30')
    expect(times).toHaveLength(14)
  })

  it('handles several working windows in a day (breaks)', () => {
    const businessHours = [
      { weekday: 2, start: '09:00', end: '12:00' },
      { weekday: 2, start: '13:00', end: '17:00' },
    ]
    const times = wallTimes(computeAppointmentSlots(input({ businessHours })))
    expect(times).toEqual(['09:00', '09:30', '10:00', '10:30', '11:00', '13:00', '13:30', '14:00', '14:30', '15:00', '15:30', '16:00'])
  })

  it('skips starts that overlap a booking, including its buffer', () => {
    const busy = [{ staffId: 'a', start: new Date('2027-03-09T18:00:00Z'), end: new Date('2027-03-09T19:15:00Z') }]
    const times = wallTimes(computeAppointmentSlots(input({ busy })))
    expect(times.slice(0, 3)).toEqual(['09:00', '11:30', '12:00'])
  })

  it('lets a visit end exactly when the next booking starts', () => {
    const busy = [{ staffId: 'a', start: new Date('2027-03-09T18:00:00Z'), end: new Date('2027-03-09T19:00:00Z') }]
    const times = wallTimes(computeAppointmentSlots(input({ busy })))
    expect(times).toContain('09:00')
    expect(times).not.toContain('09:30')
    expect(times).toContain('11:00')
  })

  it('blocks everyone during business closures', () => {
    const busy = [{ staffId: null, start: new Date('2027-03-09T17:00:00Z'), end: new Date('2027-03-10T01:00:00Z') }]
    expect(wallTimes(computeAppointmentSlots(input({ busy })))).toEqual([])
  })

  it('merges staff for "any available" and lists who is free', () => {
    const staff = [
      { id: 'a', hours: [], durationMin: 60 },
      { id: 'b', hours: [], durationMin: 60 },
    ]
    const busy = [{ staffId: 'a', start: new Date('2027-03-09T17:00:00Z'), end: new Date('2027-03-09T20:00:00Z') }]
    const slots = computeAppointmentSlots(input({ staff, busy }))[0].slots
    expect(slots.find((s) => wallTimeOf(new Date(s.start), TZ) === '09:00')?.staffIds).toEqual(['b'])
    expect(slots.find((s) => wallTimeOf(new Date(s.start), TZ) === '13:00')?.staffIds).toEqual(['a', 'b'])
  })

  it('keeps staff hours inside business hours', () => {
    const staff = [{ id: 'b', hours: [{ weekday: 2, start: '12:00', end: '20:00' }], durationMin: 60 }]
    const times = wallTimes(computeAppointmentSlots(input({ staff })))
    expect(times[0]).toBe('12:00')
    expect(times.at(-1)).toBe('16:00')
  })

  it('uses staff hours alone when the business has none', () => {
    const staff = [{ id: 'b', hours: [{ weekday: 2, start: '18:00', end: '20:00' }], durationMin: 60 }]
    const times = wallTimes(computeAppointmentSlots(input({ staff, businessHours: [] })))
    expect(times).toEqual(['18:00', '18:30', '19:00'])
  })

  it('respects minimum notice, including a stricter per-service lead time', () => {
    const now = new Date('2027-03-09T18:10:00Z') // Tue 10:10
    expect(wallTimes(computeAppointmentSlots(input({ now, rules: { slotIntervalMin: 30, minNoticeMin: 60, maxDaysAhead: 30, dailyCap: null } })))[0]).toBe('11:30')
    expect(wallTimes(computeAppointmentSlots(input({ now, serviceLeadTimeMin: 180 })))[0]).toBe('13:30')
  })

  it('stops at the booking horizon and never offers past days', () => {
    const days = computeAppointmentSlots(input({ from: '2027-03-01', to: '2027-03-31', rules: { slotIntervalMin: 30, minNoticeMin: 0, maxDaysAhead: 2, dailyCap: null } }))
    expect(days.map((d) => d.date)).toEqual(['2027-03-08', '2027-03-09', '2027-03-10'])
  })

  it('closes a day that reached its cap', () => {
    const days = computeAppointmentSlots(input({ rules: { slotIntervalMin: 30, minNoticeMin: 0, maxDaysAhead: 30, dailyCap: 2 }, dailyCounts: { [TUESDAY]: 2 } }))
    expect(days[0].slots).toEqual([])
    const open = computeAppointmentSlots(input({ rules: { slotIntervalMin: 30, minNoticeMin: 0, maxDaysAhead: 30, dailyCap: 2 }, dailyCounts: { [TUESDAY]: 1 } }))
    expect(open[0].slots.length).toBeGreaterThan(0)
  })

  it('only offers the service on its weekdays', () => {
    const days = computeAppointmentSlots(input({ from: '2027-03-08', to: '2027-03-10', serviceWeekdays: [2] }))
    expect(days.map((d) => d.slots.length > 0)).toEqual([false, true, false])
  })

  describe('daylight saving time', () => {
    it('spring forward: the skipped hour is not offered and later times are PDT', () => {
      const now = new Date('2027-03-12T16:00:00Z')
      const days = computeAppointmentSlots(input({
        now,
        from: '2027-03-14',
        to: '2027-03-14',
        rules: { slotIntervalMin: 60, minNoticeMin: 0, maxDaysAhead: 30, dailyCap: null },
        businessHours: [{ weekday: 0, start: '01:00', end: '05:00' }],
      }))
      expect(days[0].slots.map((s) => s.start)).toEqual([
        '2027-03-14T09:00:00.000Z', // 01:00 PST
        '2027-03-14T10:00:00.000Z', // 03:00 PDT
        '2027-03-14T11:00:00.000Z', // 04:00 PDT
      ])
    })

    it('spring forward: regular hours start at 9:00 PDT', () => {
      const now = new Date('2027-03-12T16:00:00Z')
      const days = computeAppointmentSlots(input({ now, from: '2027-03-15', to: '2027-03-15' }))
      expect(days[0].slots[0].start).toBe('2027-03-15T16:00:00.000Z')
    })

    it('fall back: the repeated hour gives an extra hour of slots', () => {
      const now = new Date('2027-11-05T16:00:00Z')
      const days = computeAppointmentSlots(input({
        now,
        from: '2027-11-07',
        to: '2027-11-07',
        rules: { slotIntervalMin: 60, minNoticeMin: 0, maxDaysAhead: 30, dailyCap: null },
        businessHours: [{ weekday: 0, start: '00:00', end: '03:00' }],
      }))
      expect(days[0].slots).toHaveLength(4)
    })

    it('fall back: a visit spanning the repeated hour still needs its full real duration', () => {
      // 00:00–03:00 local on 2027-11-07 is 4 real hours; a 2-hour visit fits 3 hourly starts
      const now = new Date('2027-11-05T16:00:00Z')
      const days = computeAppointmentSlots(input({
        now,
        from: '2027-11-07',
        to: '2027-11-07',
        rules: { slotIntervalMin: 60, minNoticeMin: 0, maxDaysAhead: 30, dailyCap: null },
        businessHours: [{ weekday: 0, start: '00:00', end: '03:00' }],
        staff: [{ id: 'a', hours: [], durationMin: 120 }],
      }))
      expect(days[0].slots).toHaveLength(3)
      expect(days[0].slots[0].end).toBe('2027-11-07T09:00:00.000Z')
    })

    it('a closure stored by the hours editor covers the whole DST day', () => {
      // closureInterval('2027-03-14') = [08:00Z, 07:00Z next day): the short day is 23 hours
      const now = new Date('2027-03-12T16:00:00Z')
      const busy = [{ staffId: null, start: new Date('2027-03-14T08:00:00Z'), end: new Date('2027-03-15T07:00:00Z') }]
      const days = computeAppointmentSlots(input({
        now,
        from: '2027-03-14',
        to: '2027-03-15',
        businessHours: [0, 1].map((weekday) => ({ weekday, start: '00:00', end: '24:00' })),
        busy,
      }))
      expect(days[0].slots).toEqual([])
      expect(wallTimes([days[1]])[0]).toBe('00:00')
    })
  })

  it('blocks only the staff member who is off', () => {
    const staff = [
      { id: 'a', hours: [], durationMin: 60 },
      { id: 'b', hours: [], durationMin: 60 },
    ]
    // a is off all of Tuesday
    const busy = [{ staffId: 'a', start: new Date('2027-03-09T08:00:00Z'), end: new Date('2027-03-10T08:00:00Z') }]
    const slots = computeAppointmentSlots(input({ staff, busy }))[0].slots
    expect(slots).toHaveLength(15)
    expect(slots.every((s) => s.staffIds.length === 1 && s.staffIds[0] === 'b')).toBe(true)
  })

  it('gives each staff member their own visit end under "any"', () => {
    const staff = [
      { id: 'fast', hours: [], durationMin: 45 },
      { id: 'slow', hours: [], durationMin: 75 },
    ]
    const days = computeAppointmentSlots(input({ staff }))
    const first = days[0].slots[0]
    expect(first.staffIds).toEqual(['fast', 'slow'])
    expect(first.endsByStaff).toEqual({ fast: '2027-03-09T17:45:00.000Z', slow: '2027-03-09T18:15:00.000Z' })
    // 16:00 fits only the 45-minute visit before 17:00
    const last = days[0].slots.at(-1)!
    expect(wallTimeOf(new Date(last.start), TZ)).toBe('16:00')
    expect(last.staffIds).toEqual(['fast'])
  })

  it('treats a 24:00 close as midnight', () => {
    const businessHours = [{ weekday: 2, start: '22:00', end: '24:00' }]
    const times = wallTimes(computeAppointmentSlots(input({ businessHours })))
    expect(times).toEqual(['22:00', '22:30', '23:00'])
  })

  it('combines business hours (W4 rows) with a staff break', () => {
    const businessHours = [{ weekday: 2, start: '09:00', end: '18:00' }]
    const staff = [{ id: 'a', hours: [{ weekday: 2, start: '08:00', end: '12:00' }, { weekday: 2, start: '13:00', end: '15:00' }], durationMin: 60 }]
    const times = wallTimes(computeAppointmentSlots(input({ businessHours, staff })))
    expect(times).toEqual(['09:00', '09:30', '10:00', '10:30', '11:00', '13:00', '13:30', '14:00'])
  })

  it('offers nothing on a day the business is closed by its weekly hours, even with staff hours', () => {
    const staff = [{ id: 'a', hours: [{ weekday: 0, start: '09:00', end: '17:00' }], durationMin: 60 }]
    const days = computeAppointmentSlots(input({ staff, from: '2027-03-14', to: '2027-03-14', now: new Date('2027-03-12T16:00:00Z') }))
    expect(days[0].slots).toEqual([])
  })

  it('isSlotAvailable re-checks a specific start and staff member', () => {
    const base = input()
    expect(isSlotAvailable(base, '2027-03-09T17:00:00Z', 'a')).toBe(true)
    expect(isSlotAvailable(base, '2027-03-09T17:10:00Z', 'a')).toBe(false)
    expect(isSlotAvailable(base, '2027-03-09T17:00:00Z', 'b')).toBe(false)
    const busy = [{ staffId: 'a', start: new Date('2027-03-09T17:00:00Z'), end: new Date('2027-03-09T18:00:00Z') }]
    expect(isSlotAvailable({ ...base, busy }, '2027-03-09T17:00:00Z', 'a')).toBe(false)
  })
})
