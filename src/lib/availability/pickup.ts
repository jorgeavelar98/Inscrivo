/**
 * Pickup-window availability for food preorders (the Preordy model): recurring weekly windows,
 * each with an optional capacity in orders, minus business closures, after the lead time and
 * inside the horizon. Pure, like ./appointments.ts.
 */
import { eachDate, localDateOf, weekdayOf, zonedInstant, type LocalDate } from '@/lib/time'
import { horizonEnd, type BusyInterval } from './appointments'

export interface PickupWindowRule {
  id: string
  weekday: number
  start: string
  end: string
  /** Orders per occurrence; null = unlimited */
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
  /** Orders already placed: key `${windowId}:${date}` (see ordersUsed) */
  used: Record<string, number>
  /** Places this order needs (1: capacity counts orders) */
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

/** A preorder as the capacity count sees it. */
export interface PickupBookingRow {
  pickupWindowId: string | null
  localDate: LocalDate | null
  status: string
  holdExpiresAt: string | null
}

/**
 * Orders per window occurrence, counted the way create_booking counts them: placed orders
 * (pending, confirmed, ready, completed) and payment holds that haven't expired.
 */
export function ordersUsed(rows: PickupBookingRow[], now: Date): Record<string, number> {
  const used: Record<string, number> = {}
  for (const r of rows) {
    if (!r.pickupWindowId || !r.localDate) continue
    const counts =
      ['pending', 'confirmed', 'ready', 'completed'].includes(r.status) ||
      (r.status === 'awaiting_payment' && r.holdExpiresAt !== null && new Date(r.holdExpiresAt).getTime() >= now.getTime())
    if (!counts) continue
    const key = usedKey(r.pickupWindowId, r.localDate)
    used[key] = (used[key] ?? 0) + 1
  }
  return used
}
