/**
 * When a booking's reminder emails are due (pure, tested in reminders.test.ts). The scheduled
 * tick (reminder-tick.ts) asks this for each booking whose next reminder is due or that changed
 * (booking_reminders), and queues what is due in the email outbox under a key per reminder and
 * start time, so a reminder goes out once however often or however many ticks ask, and a booking
 * moved to another time gets its own. Then it asks when to look next (nextReminderAt).
 *
 * - The customer is reminded of a confirmed booking or a ready order.
 * - A request the business hasn't answered yet reminds the business instead (owner_pending).
 * - Each reminder is due `hours` before the start, in real hours (a 24-hour reminder across a
 *   clock change is still 24 hours before; the email shows the time in the business's zone).
 * - A reminder whose moment had passed when the booking got its time (or, for the customer, was
 *   confirmed) is skipped: the customer just got their confirmation.
 * - When several are due at once (a tick missed), only the latest is sent.
 * - Nothing once the booking has started.
 */
import type { AuditEntry, BookingStatus } from './status'

export type ReminderKind = 'reminder' | 'owner_pending'

export interface ReminderBooking {
  status: BookingStatus
  startsAt: string
  /** When the booking got its current time: placed, or last moved (scheduledAt) */
  scheduledAt: string
  /** When the business confirmed it, if it did */
  confirmedAt: string | null
}

export interface DueReminder {
  kind: ReminderKind
  /** Which of the business's reminder times (reminderHoursBefore) */
  hours: number
}

const CUSTOMER_REMINDED: readonly BookingStatus[] = ['confirmed', 'ready']

function kindFor(status: BookingStatus): ReminderKind | null {
  if (CUSTOMER_REMINDED.includes(status)) return 'reminder'
  if (status === 'pending') return 'owner_pending'
  return null
}

/** The booking's reminder moments that count: who is reminded, and each time not before they last heard */
function moments(booking: ReminderBooking, hoursBefore: readonly number[]): { kind: ReminderKind; start: number; times: { h: number; at: number }[] } | null {
  const kind = kindFor(booking.status)
  if (!kind) return null
  const start = new Date(booking.startsAt).getTime()
  if (!Number.isFinite(start)) return null
  const scheduled = new Date(booking.scheduledAt).getTime()
  const confirmed = booking.confirmedAt ? new Date(booking.confirmedAt).getTime() : scheduled
  // The customer hears from the business once it is confirmed; the owner once it is requested
  const since = kind === 'reminder' ? Math.max(scheduled, confirmed) : scheduled
  const times = hoursBefore
    .filter((h) => Number.isFinite(h) && h > 0)
    .map((h) => ({ h, at: start - h * 3_600_000 }))
    .filter((r) => r.at >= since)
  return { kind, start, times }
}

/** The reminder due now for this booking, if any. */
export function dueReminder(booking: ReminderBooking, hoursBefore: readonly number[], now: Date): DueReminder | null {
  const m = moments(booking, hoursBefore)
  if (!m || m.start <= now.getTime()) return null
  const due = m.times.filter((r) => r.at <= now.getTime())
  if (!due.length) return null
  // The latest one due (the fewest hours before), when a tick missed the others
  const latest = due.reduce((a, b) => (b.h < a.h ? b : a))
  return { kind: m.kind, hours: latest.h }
}

/**
 * When this booking's next reminder becomes due, after `now`; null when none is left. The tick
 * writes it to booking_reminders.due_at and looks again only then, or once the booking changes.
 */
export function nextReminderAt(booking: ReminderBooking, hoursBefore: readonly number[], now: Date): Date | null {
  const m = moments(booking, hoursBefore)
  if (!m || m.start <= now.getTime()) return null
  const later = m.times.filter((r) => r.at > now.getTime()).map((r) => r.at)
  return later.length ? new Date(Math.min(...later)) : null
}

/** When the booking got its current time: its last move, else when it was placed. */
export function scheduledAt(createdAt: string, audit: readonly AuditEntry[]): string {
  const moved = audit.findLast((e) => e.action === 'rescheduled')
  return moved?.at ?? createdAt
}

/** The occurrence in the reminder's outbox key: one per reminder time and start time */
export function reminderOccurrence(reminder: DueReminder, startsAt: string): string {
  return `${reminder.hours}h:${new Date(startsAt).getTime()}`
}
