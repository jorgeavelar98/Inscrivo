/**
 * Pickup-window availability for food preorders (the Preordy model): recurring weekly windows,
 * each with an optional capacity in units, minus business closures, after the lead time and
 * inside the horizon. Pure, like ./appointments.ts.
 */
import { eachDate, localDateOf, weekdayOf, zonedInstant, type LocalDate } from '@/lib/time'
import { horizonEnd, type BusyInterval } from './appointments'

export interface PickupWindowRule {
  id: string
  weekday: number
  start: string
  end: string
  /** Units per occurrence; null = unlimited */
  capacity: number | null
}

export interface PickupAvailabilityInput {
  timezone: string
  now: Date
  from: LocalDate
  to: LocalDate
  /** Longest lead time across the cart (and the business minimum) */
  leadTimeMin: number
  maxDaysAhead: number
  windows: PickupWindowRule[]
  /** Business-wide closures (time_off with no staff) */
  closures: Pick<BusyInterval, 'start' | 'end'>[]
  /** Units already booked: key `${windowId}:${date}` */
  used: Record<string, number>
  /** Units the customer wants */
  quantity: number
  /** Weekdays every item in the cart is available; null = any */
  weekdays: number[] | null
}

export interface PickupOption {
  windowId: string
  date: LocalDate
  start: string
  end: string
  /** null when the window has no capacity limit */
  remaining: number | null
}

export function usedKey(windowId: string, date: LocalDate): string {
  return `${windowId}:${date}`
}

export function computePickupOptions(input: PickupAvailabilityInput): PickupOption[] {
  const { timezone: tz, now } = input
  const today = localDateOf(now, tz)
  const lastDay = horizonEnd(now, tz, input.maxDaysAhead)
  const from = input.from < today ? today : input.from
  const to = input.to > lastDay ? lastDay : input.to
  if (from > to) return []
  const earliest = now.getTime() + input.leadTimeMin * 60_000

  const options: PickupOption[] = []
  for (const date of eachDate(from, to)) {
    const weekday = weekdayOf(date)
    if (input.weekdays && !input.weekdays.includes(weekday)) continue
    for (const w of input.windows) {
      if (w.weekday !== weekday) continue
      const start = zonedInstant(date, w.start, tz)
      const end = zonedInstant(date, w.end, tz)
      if (start.getTime() < earliest) continue
      if (input.closures.some((c) => c.start < end && start < c.end)) continue
      const remaining = w.capacity === null ? null : w.capacity - (input.used[usedKey(w.id, date)] ?? 0)
      if (remaining !== null && remaining < input.quantity) continue
      options.push({ windowId: w.id, date, start: start.toISOString(), end: end.toISOString(), remaining })
    }
  }
  return options.sort((a, b) => a.start.localeCompare(b.start))
}
