/**
 * Timezone-aware date helpers. Business times ("9:00 on Tuesday") are wall-clock times in the
 * business's IANA timezone; instants are plain Dates. Dates without a time are 'YYYY-MM-DD'
 * strings ("local dates"), which never shift with the viewer's timezone.
 */
import { TZDate } from '@date-fns/tz'
import { format } from 'date-fns'

export type LocalDate = string // YYYY-MM-DD
export type WallTime = string // HH:mm or HH:mm:ss

const LOCAL_DATE_RE = /^\d{4}-\d{2}-\d{2}$/

export function isLocalDate(value: string): value is LocalDate {
  return LOCAL_DATE_RE.test(value)
}

/** Minutes since midnight for 'HH:mm[:ss]'. */
export function wallTimeToMinutes(time: WallTime): number {
  const [h, m] = time.split(':').map(Number)
  return h * 60 + m
}

export function minutesToWallTime(minutes: number): string {
  const h = Math.floor(minutes / 60)
  const m = minutes % 60
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`
}

/** The instant at which the wall clock in `tz` reads `time` on `date`. DST gaps roll forward. */
export function zonedInstant(date: LocalDate, time: WallTime, tz: string): Date {
  const [y, mo, d] = date.split('-').map(Number)
  const minutes = wallTimeToMinutes(time)
  // 24:00 means the end of the day
  return new Date(new TZDate(y, mo - 1, d, Math.floor(minutes / 60), minutes % 60, tz).getTime())
}

/** The local date in `tz` at `instant`. */
export function localDateOf(instant: Date, tz: string): LocalDate {
  return format(new TZDate(instant.getTime(), tz), 'yyyy-MM-dd')
}

/** 'HH:mm' wall time in `tz` at `instant`. */
export function wallTimeOf(instant: Date, tz: string): string {
  return format(new TZDate(instant.getTime(), tz), 'HH:mm')
}

/** 0 = Sunday .. 6 = Saturday. A calendar fact, so no timezone is involved. */
export function weekdayOf(date: LocalDate): number {
  return new Date(`${date}T00:00:00Z`).getUTCDay()
}

export function addDays(date: LocalDate, days: number): LocalDate {
  const d = new Date(`${date}T00:00:00Z`)
  d.setUTCDate(d.getUTCDate() + days)
  return d.toISOString().slice(0, 10)
}

/** Every local date from `start` to `end`, inclusive. */
export function eachDate(start: LocalDate, end: LocalDate): LocalDate[] {
  const out: LocalDate[] = []
  for (let d = start; d <= end; d = addDays(d, 1)) out.push(d)
  return out
}

/** Whole days from `a` to `b` (b - a). */
export function daysBetween(a: LocalDate, b: LocalDate): number {
  return Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / 86_400_000)
}

export function formatInZone(instant: Date | string, tz: string, locale: string, options: Intl.DateTimeFormatOptions): string {
  return new Intl.DateTimeFormat(locale, { timeZone: tz, ...options }).format(new Date(instant))
}

/** "Tue, Mar 4" in the business's timezone */
export function formatDay(date: LocalDate, locale: string): string {
  return new Intl.DateTimeFormat(locale, { weekday: 'short', month: 'short', day: 'numeric', timeZone: 'UTC' }).format(
    new Date(`${date}T12:00:00Z`),
  )
}

/** "Tue, Dec 24 – Thu, Dec 26", or one day when `from` and `to` match */
export function formatDayRange(from: LocalDate, to: LocalDate, locale: string): string {
  // Not Intl's formatRange: its spacing around the dash differs between ICU versions (server vs
  // browser), which breaks hydration
  return from === to ? formatDay(from, locale) : `${formatDay(from, locale)} – ${formatDay(to, locale)}`
}

export function formatTime(instant: Date | string, tz: string, locale: string): string {
  return formatInZone(instant, tz, locale, { hour: 'numeric', minute: '2-digit' })
}

export function formatDateTime(instant: Date | string, tz: string, locale: string): string {
  return formatInZone(instant, tz, locale, { weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })
}

export const SUPPORTED_TIMEZONES = [
  { value: 'America/Los_Angeles', label: 'Pacific Time (PT)' },
  { value: 'America/Denver', label: 'Mountain Time (MT)' },
  { value: 'America/Phoenix', label: 'Arizona (no DST)' },
  { value: 'America/Chicago', label: 'Central Time (CT)' },
  { value: 'America/New_York', label: 'Eastern Time (ET)' },
  { value: 'America/Anchorage', label: 'Alaska (AKT)' },
  { value: 'Pacific/Honolulu', label: 'Hawaii (HT)' },
  { value: 'America/Puerto_Rico', label: 'Atlantic (AST)' },
  { value: 'America/Mexico_City', label: 'Mexico City (CST)' },
] as const

export const DEFAULT_TIMEZONE = 'America/Los_Angeles'
