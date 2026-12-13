/**
 * Business opening hours and closures as the dashboard edits them. Pure, so the rules that feed
 * the availability engine are unit tested (model.test.ts).
 *
 * The editor works on a week of 7 days (index = weekday, 0 = Sunday), each open or closed with
 * one or more ranges (breaks are gaps between ranges). Storage is `schedules` rows with no staff
 * member: one row per range (`WeeklyHoursRow`).
 *
 * A closure is whole local days, from and to inclusive, stored in `time_off` (no staff member)
 * as the instants of the first day's midnight and the midnight after the last day.
 */
import { z } from 'zod'
import type { WeeklyHoursRow } from '@/lib/availability/appointments'
import { addDays, isLocalDate, localDateOf, wallTimeToMinutes, zonedInstant, type LocalDate } from '@/lib/time'

export const MAX_RANGES_PER_DAY = 4
export const MAX_CLOSURE_DAYS = 366
export const MAX_REASON_LENGTH = 120

export interface TimeRange {
  /** 'HH:mm' */
  start: string
  /** 'HH:mm'; '24:00' is midnight at the end of the day */
  end: string
}

export interface DayHours {
  open: boolean
  ranges: TimeRange[]
}

/** Index = weekday, 0 = Sunday .. 6 = Saturday */
export type WeekHours = DayHours[]

/** Monday first, the order owners read a week in */
export const WEEK_ORDER = [1, 2, 3, 4, 5, 6, 0] as const
export const WEEKDAYS = [1, 2, 3, 4, 5] as const
/** Sorts weekdays (0 = Sunday) into WEEK_ORDER */
export const byWeekOrder = (a: number, b: number) => ((a + 6) % 7) - ((b + 6) % 7)

export const DEFAULT_RANGE: TimeRange = { start: '09:00', end: '17:00' }

const wallTime = /^([01]\d|2[0-3]):[0-5]\d$/

/**
 * A time from an `<input type="time">`. An end of 00:00 means "until midnight", which the
 * database stores as 24:00 (Postgres `time` accepts it, and end > start then holds).
 */
export function normalizeEnd(end: string): string {
  return end === '00:00' ? '24:00' : end
}

export function emptyWeek(): WeekHours {
  return Array.from({ length: 7 }, () => ({ open: false, ranges: [] }))
}

/** Stored rows to the editor's week. Days with no rows are closed; midnight reads as 00:00. */
export function weekFromRows(rows: WeeklyHoursRow[]): WeekHours {
  const week = emptyWeek()
  for (const row of [...rows].sort((a, b) => a.weekday - b.weekday || a.start.localeCompare(b.start))) {
    const day = week[row.weekday]
    if (!day) continue
    day.open = true
    const end = row.end.slice(0, 5)
    // <input type="time"> can't show 24:00; rowsFromWeek turns 00:00 back into it
    day.ranges.push({ start: row.start.slice(0, 5), end: end === '24:00' ? '00:00' : end })
  }
  return week
}

/**
 * The week as it is saved and compared: closed days lose their ranges (the editor keeps them while
 * a day is off, so switching it back on restores them) and open days list theirs by start time.
 */
export function normalizeWeek(week: WeekHours): WeekHours {
  return week.map((day) => (day.open ? { open: true, ranges: [...day.ranges].sort((a, b) => a.start.localeCompare(b.start)) } : { open: false, ranges: [] }))
}

/** The editor's week to rows: open days only, ranges sorted, ends normalized. */
export function rowsFromWeek(week: WeekHours): WeeklyHoursRow[] {
  return week.flatMap((day, weekday) =>
    day.open
      ? day.ranges
          .map((r) => ({ weekday, start: r.start, end: normalizeEnd(r.end) }))
          .sort((a, b) => a.start.localeCompare(b.start))
      : [],
  )
}

export type HoursIssue = 'format' | 'order' | 'overlap' | 'empty' | 'tooMany'

/**
 * What is wrong with each day, keyed by weekday then range index (-1 for the day itself).
 * Overnight ranges (22:00 to 02:00) are not supported: they read as end before start ('order').
 */
export function hoursIssues(week: WeekHours): Map<number, Map<number, HoursIssue>> {
  const issues = new Map<number, Map<number, HoursIssue>>()
  const flag = (weekday: number, index: number, issue: HoursIssue) => {
    const day = issues.get(weekday) ?? new Map<number, HoursIssue>()
    if (!day.has(index)) day.set(index, issue)
    issues.set(weekday, day)
  }
  week.forEach((day, weekday) => {
    if (!day.open) return
    if (!day.ranges.length) return flag(weekday, -1, 'empty')
    if (day.ranges.length > MAX_RANGES_PER_DAY) flag(weekday, -1, 'tooMany')
    const valid: { index: number; start: number; end: number }[] = []
    day.ranges.forEach((r, index) => {
      if (!wallTime.test(r.start) || !wallTime.test(r.end)) return flag(weekday, index, 'format')
      const start = wallTimeToMinutes(r.start)
      const end = wallTimeToMinutes(normalizeEnd(r.end))
      if (end <= start) return flag(weekday, index, 'order')
      valid.push({ index, start, end })
    })
    valid.sort((a, b) => a.start - b.start)
    for (let i = 1; i < valid.length; i++) {
      // Touching ranges (9-12, 12-17) are fine; they just read as one
      if (valid[i].start < valid[i - 1].end) flag(weekday, valid[i].index, 'overlap')
    }
  })
  return issues
}

/** Copies one day's hours to Monday through Friday. */
export function copyToWeekdays(week: WeekHours, from: number): WeekHours {
  const source = week[from]
  return week.map((day, weekday) =>
    (WEEKDAYS as readonly number[]).includes(weekday) && weekday !== from
      ? { open: source.open, ranges: source.ranges.map((r) => ({ ...r })) }
      : day,
  )
}

const rangeSchema = z.object({ start: z.string().regex(wallTime), end: z.string().regex(wallTime) })

/** Server-side check of what the editor sends: 7 days, and no issues. */
export const weekHoursSchema = z
  .array(z.object({ open: z.boolean(), ranges: z.array(rangeSchema).max(MAX_RANGES_PER_DAY) }))
  .length(7)
  .superRefine((week, ctx) => {
    for (const [weekday, day] of hoursIssues(week)) {
      for (const [index, issue] of day) {
        ctx.addIssue({ code: 'custom', message: issue, path: index < 0 ? [weekday] : [weekday, 'ranges', index] })
      }
    }
  })

// ── Closures ────────────────────────────────────────────────────────────────────────────────────

export interface Closure {
  id: string
  /** First closed day, inclusive */
  from: LocalDate
  /** Last closed day, inclusive */
  to: LocalDate
  reason: string | null
}

export interface TimeOffRow {
  id: string
  starts_at: string
  ends_at: string
  reason: string | null
}

/** A real calendar date, 'YYYY-MM-DD' (rejects 2026-02-30) */
const isRealDate = (v: string) => isLocalDate(v) && !Number.isNaN(Date.parse(`${v}T00:00:00Z`)) && new Date(`${v}T00:00:00Z`).toISOString().startsWith(v)
const localDate = z.string().refine(isRealDate)

export const closureInputSchema = z
  .object({
    from: localDate,
    to: localDate,
    reason: z
      .string()
      .trim()
      .max(MAX_REASON_LENGTH)
      .nullish()
      .transform((v) => v || null),
  })
  .superRefine((c, ctx) => {
    // Zod still runs this when a date failed above; only compare real dates
    if (!isRealDate(c.from) || !isRealDate(c.to)) return
    if (c.to < c.from) ctx.addIssue({ code: 'custom', message: 'order', path: ['to'] })
    else if (c.to > addDays(c.from, MAX_CLOSURE_DAYS - 1)) ctx.addIssue({ code: 'custom', message: 'tooLong', path: ['to'] })
  })

export type ClosureInput = z.infer<typeof closureInputSchema>

/** The instants a closure covers in the business's timezone: [first midnight, midnight after the last day). */
export function closureInterval(closure: Pick<Closure, 'from' | 'to'>, tz: string): { starts_at: string; ends_at: string } {
  return {
    starts_at: zonedInstant(closure.from, '00:00', tz).toISOString(),
    ends_at: zonedInstant(addDays(closure.to, 1), '00:00', tz).toISOString(),
  }
}

/** A stored closure back to local days. The end is exclusive, so the last day is the one before it. */
export function closureFromRow(row: TimeOffRow, tz: string): Closure {
  const end = new Date(new Date(row.ends_at).getTime() - 1)
  return { id: row.id, from: localDateOf(new Date(row.starts_at), tz), to: localDateOf(end, tz), reason: row.reason }
}

/** Closures that haven't ended by `today` (business local date), soonest first. */
export function upcomingClosures(closures: Closure[], today: LocalDate): Closure[] {
  return closures.filter((c) => c.to >= today).sort((a, b) => a.from.localeCompare(b.from) || a.to.localeCompare(b.to))
}
