/**
 * Appointment availability: a pure function from rules and existing bookings to bookable slots.
 * No I/O, no clock reads (pass `now`), so it is exhaustively unit tested (appointments.test.ts)
 * and reused by the booking page, the server-side re-check before insert, and the dashboard.
 *
 * A slot is offered only when the whole visit (service + add-ons + buffer) fits inside one working
 * interval for at least one staff member, starts after the notice period, falls inside the booking
 * horizon, the day is under its cap, and nothing (bookings, time off) overlaps it.
 */
import { addDays, daysBetween, eachDate, localDateOf, weekdayOf, zonedInstant, type LocalDate } from '@/lib/time'

export interface WeeklyHoursRow {
  /** 0 = Sunday .. 6 = Saturday */
  weekday: number
  /** 'HH:mm' */
  start: string
  /** 'HH:mm'; '24:00' allowed */
  end: string
}

export interface AvailabilityRules {
  /** Spacing of candidate start times inside a working interval */
  slotIntervalMin: number
  /** Earliest bookable start is now + this */
  minNoticeMin: number
  /** Last bookable day is today + this (business timezone) */
  maxDaysAhead: number
  /** Max bookings per local day; null for no cap */
  dailyCap: number | null
}

export interface StaffAvailability {
  id: string
  /** The staff member's own weekly hours; empty means "same as the business" */
  hours: WeeklyHoursRow[]
  /** Visit length for this staff member (their override, plus add-on time) */
  durationMin: number
}

export interface BusyInterval {
  /** null blocks every staff member (business closure); a staff id blocks only them (their bookings, time off) */
  staffId: string | null
  start: Date
  /** Exclusive; for bookings this already includes their buffer */
  end: Date
}

export interface AppointmentAvailabilityInput {
  timezone: string
  now: Date
  /** Inclusive range of local dates to compute */
  from: LocalDate
  to: LocalDate
  rules: AvailabilityRules
  /** Weekdays the service is offered; null = any */
  serviceWeekdays: number[] | null
  /** Per-service minimum notice, when stricter than the business's */
  serviceLeadTimeMin: number | null
  bufferAfterMin: number
  businessHours: WeeklyHoursRow[]
  staff: StaffAvailability[]
  busy: BusyInterval[]
  /** Active bookings already on each local date, for the daily cap */
  dailyCounts?: Record<LocalDate, number>
}

export interface Slot {
  /** ISO instant */
  start: string
  /** ISO instant, end of the visit (without buffer) for the first listed staff member */
  end: string
  /** Staff members free for this start, in the order given */
  staffIds: string[]
  /** staff id -> ISO end of the visit with them (durations can differ per staff member) */
  endsByStaff: Record<string, string>
}

export interface DaySlots {
  date: LocalDate
  slots: Slot[]
}

interface Interval {
  start: number
  end: number
}

const MINUTE = 60_000

function hoursForDay(rows: WeeklyHoursRow[], date: LocalDate, tz: string): Interval[] {
  const weekday = weekdayOf(date)
  return rows
    .filter((r) => r.weekday === weekday)
    .map((r) => ({ start: zonedInstant(date, r.start, tz).getTime(), end: zonedInstant(date, r.end, tz).getTime() }))
    .filter((i) => i.end > i.start)
    .sort((a, b) => a.start - b.start)
}

function intersect(a: Interval[], b: Interval[]): Interval[] {
  const out: Interval[] = []
  for (const x of a) {
    for (const y of b) {
      const start = Math.max(x.start, y.start)
      const end = Math.min(x.end, y.end)
      if (end > start) out.push({ start, end })
    }
  }
  return out.sort((p, q) => p.start - q.start)
}

/** Where a staff member works on a date: their hours within the business's, or the business's. */
export function workingIntervals(
  staff: Pick<StaffAvailability, 'hours'>,
  businessHours: WeeklyHoursRow[],
  date: LocalDate,
  tz: string,
): Interval[] {
  const business = hoursForDay(businessHours, date, tz)
  if (staff.hours.length === 0) return business
  const own = hoursForDay(staff.hours, date, tz)
  // A business without opening hours defers entirely to staff schedules
  return businessHours.length === 0 ? own : intersect(own, business)
}

function overlaps(start: number, end: number, busy: Interval[]): boolean {
  return busy.some((b) => b.start < end && start < b.end)
}

/** Last local date a customer may book, given the horizon. */
export function horizonEnd(now: Date, tz: string, maxDaysAhead: number): LocalDate {
  return addDays(localDateOf(now, tz), maxDaysAhead)
}

export function computeAppointmentSlots(input: AppointmentAvailabilityInput): DaySlots[] {
  const { timezone: tz, now, rules } = input
  const today = localDateOf(now, tz)
  const lastDay = horizonEnd(now, tz, rules.maxDaysAhead)
  const notice = Math.max(rules.minNoticeMin, input.serviceLeadTimeMin ?? 0)
  const earliest = now.getTime() + notice * MINUTE
  const step = Math.max(5, rules.slotIntervalMin) * MINUTE
  const buffer = input.bufferAfterMin * MINUTE

  const from = input.from < today ? today : input.from
  const to = input.to > lastDay ? lastDay : input.to
  if (from > to || daysBetween(from, to) > 400) return []

  const busyByStaff = new Map<string, Interval[]>()
  for (const s of input.staff) busyByStaff.set(s.id, [])
  const everyone: Interval[] = []
  for (const b of input.busy) {
    const interval = { start: b.start.getTime(), end: b.end.getTime() }
    if (b.staffId === null) everyone.push(interval)
    else busyByStaff.get(b.staffId)?.push(interval)
  }

  const days: DaySlots[] = []
  for (const date of eachDate(from, to)) {
    if (input.serviceWeekdays && !input.serviceWeekdays.includes(weekdayOf(date))) {
      days.push({ date, slots: [] })
      continue
    }
    if (rules.dailyCap !== null && (input.dailyCounts?.[date] ?? 0) >= rules.dailyCap) {
      days.push({ date, slots: [] })
      continue
    }

    const byStart = new Map<number, Slot>()
    for (const staff of input.staff) {
      const busy = [...(busyByStaff.get(staff.id) ?? []), ...everyone]
      const visit = staff.durationMin * MINUTE
      for (const interval of workingIntervals(staff, input.businessHours, date, tz)) {
        for (let start = interval.start; start + visit + buffer <= interval.end; start += step) {
          if (start < earliest) continue
          if (overlaps(start, start + visit + buffer, busy)) continue
          const end = new Date(start + visit).toISOString()
          const existing = byStart.get(start)
          if (existing) {
            existing.staffIds.push(staff.id)
            existing.endsByStaff[staff.id] = end
          } else {
            byStart.set(start, { start: new Date(start).toISOString(), end, staffIds: [staff.id], endsByStaff: { [staff.id]: end } })
          }
        }
      }
    }

    days.push({ date, slots: [...byStart.entries()].sort((a, b) => a[0] - b[0]).map(([, slot]) => slot) })
  }
  return days
}

/** Is this exact start bookable with this staff member? Used to re-check right before insert. */
export function isSlotAvailable(input: AppointmentAvailabilityInput, startIso: string, staffId: string): boolean {
  const date = localDateOf(new Date(startIso), input.timezone)
  const day = computeAppointmentSlots({ ...input, from: date, to: date })[0]
  return Boolean(day?.slots.some((s) => s.start === new Date(startIso).toISOString() && s.staffIds.includes(staffId)))
}
