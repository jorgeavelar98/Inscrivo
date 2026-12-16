import { describe, expect, it } from 'vitest'
import { dueReminder, nextReminderAt, reminderOccurrence, scheduledAt, type ReminderBooking } from './reminders'
import { zonedInstant } from '@/lib/time'

const start = '2027-03-10T17:00:00.000Z'
const at = (h: number) => new Date(new Date(start).getTime() - h * 3_600_000)
const booking = (over: Partial<ReminderBooking> = {}): ReminderBooking => ({
  status: 'confirmed',
  startsAt: start,
  scheduledAt: at(24 * 5).toISOString(),
  confirmedAt: at(24 * 5).toISOString(),
  ...over,
})

describe('dueReminder', () => {
  it('is due from its moment until the start', () => {
    expect(dueReminder(booking(), [24], at(24.01))).toBeNull()
    expect(dueReminder(booking(), [24], at(24))).toEqual({ kind: 'reminder', hours: 24 })
    expect(dueReminder(booking(), [24], at(1))).toEqual({ kind: 'reminder', hours: 24 })
    expect(dueReminder(booking(), [24], at(0))).toBeNull()
  })

  it('picks the latest one due when several are', () => {
    expect(dueReminder(booking(), [48, 24, 2], at(30))).toEqual({ kind: 'reminder', hours: 48 })
    expect(dueReminder(booking(), [48, 24, 2], at(20))).toEqual({ kind: 'reminder', hours: 24 })
    expect(dueReminder(booking(), [2, 48, 24], at(1))).toEqual({ kind: 'reminder', hours: 2 })
  })

  it('skips a reminder whose moment had passed when the booking was placed or moved', () => {
    const late = booking({ scheduledAt: at(10).toISOString(), confirmedAt: at(10).toISOString() })
    expect(dueReminder(late, [24], at(5))).toBeNull()
    expect(dueReminder(late, [24, 2], at(1.5))).toEqual({ kind: 'reminder', hours: 2 })
  })

  it('skips a customer reminder whose moment passed before the business confirmed', () => {
    const confirmedLate = booking({ confirmedAt: at(12).toISOString() })
    expect(dueReminder(confirmedLate, [24], at(6))).toBeNull()
  })

  it('reminds the business, not the customer, of a request it hasn\'t answered', () => {
    expect(dueReminder(booking({ status: 'pending', confirmedAt: null }), [24], at(23))).toEqual({ kind: 'owner_pending', hours: 24 })
    expect(dueReminder(booking({ status: 'ready' }), [24], at(23))).toEqual({ kind: 'reminder', hours: 24 })
    for (const status of ['awaiting_payment', 'canceled', 'declined', 'expired', 'completed', 'no_show'] as const) {
      expect(dueReminder(booking({ status }), [24], at(23))).toBeNull()
    }
  })

  it('sends nothing without reminder times', () => {
    expect(dueReminder(booking(), [], at(1))).toBeNull()
  })

  it('counts real hours across a clock change', () => {
    // Sunday 2027-03-14 10:00 in Los Angeles, the morning the clocks go forward
    const sunday = zonedInstant('2027-03-14', '10:00', 'America/Los_Angeles').toISOString()
    const b = booking({ startsAt: sunday, scheduledAt: '2027-03-01T00:00:00Z', confirmedAt: null })
    // 24 real hours before is Saturday 09:00 local time (PST), not 10:00
    const saturday9 = zonedInstant('2027-03-13', '09:00', 'America/Los_Angeles')
    expect(dueReminder(b, [24], new Date(saturday9.getTime() - 60_000))).toBeNull()
    expect(dueReminder(b, [24], saturday9)).toEqual({ kind: 'reminder', hours: 24 })
  })
})

describe('nextReminderAt', () => {
  it('is the earliest reminder moment still ahead', () => {
    expect(nextReminderAt(booking(), [48, 24, 2], at(72))).toEqual(at(48))
    expect(nextReminderAt(booking(), [2, 48, 24], at(30))).toEqual(at(24))
    expect(nextReminderAt(booking(), [48, 24, 2], at(24))).toEqual(at(2))
  })

  it('is null once none is left, or the booking started', () => {
    expect(nextReminderAt(booking(), [48, 24], at(10))).toBeNull()
    expect(nextReminderAt(booking(), [24], at(0))).toBeNull()
    expect(nextReminderAt(booking(), [], at(72))).toBeNull()
  })

  it('leaves out moments before the booking got its time or was confirmed', () => {
    const late = booking({ scheduledAt: at(10).toISOString(), confirmedAt: at(10).toISOString() })
    expect(nextReminderAt(late, [24, 2], at(9))).toEqual(at(2))
    expect(nextReminderAt(booking({ confirmedAt: at(30).toISOString() }), [48, 24], at(31))).toEqual(at(24))
  })

  it('is null for a booking nobody is reminded of', () => {
    for (const status of ['awaiting_payment', 'canceled', 'declined', 'expired', 'completed', 'no_show'] as const) {
      expect(nextReminderAt(booking({ status }), [24], at(48))).toBeNull()
    }
    expect(nextReminderAt(booking({ status: 'pending', confirmedAt: null }), [24], at(48))).toEqual(at(24))
  })

  it('agrees with dueReminder: due exactly at the moment it names', () => {
    const next = nextReminderAt(booking(), [48, 24], at(60))!
    expect(dueReminder(booking(), [48, 24], new Date(next.getTime() - 1))).toBeNull()
    expect(dueReminder(booking(), [48, 24], next)).toEqual({ kind: 'reminder', hours: 48 })
  })
})

describe('scheduledAt and the reminder key', () => {
  it('is the last move, else when the booking was placed', () => {
    const created = '2027-03-01T00:00:00Z'
    expect(scheduledAt(created, [])).toBe(created)
    const audit = [
      { at: '2027-03-02T00:00:00Z', actor: 'customer' as const, action: 'rescheduled' as const },
      { at: '2027-03-03T00:00:00Z', actor: 'owner' as const, action: 'confirm' as const },
      { at: '2027-03-04T00:00:00Z', actor: 'customer' as const, action: 'rescheduled' as const },
    ]
    expect(scheduledAt(created, audit)).toBe('2027-03-04T00:00:00Z')
  })

  it('gives a moved booking a new key for the same reminder', () => {
    const r = { kind: 'reminder' as const, hours: 24 }
    expect(reminderOccurrence(r, start)).toBe(`24h:${new Date(start).getTime()}`)
    expect(reminderOccurrence(r, '2027-03-11T17:00:00.000Z')).not.toBe(reminderOccurrence(r, start))
  })
})
