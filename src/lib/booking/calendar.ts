/**
 * Calendar geometry for the dashboard's day and week views, in the business's timezone.
 * Pure and tested (calendar.test.ts).
 */
import { daysBetween, localDateOf, wallTimeOf, wallTimeToMinutes, type LocalDate } from '@/lib/time'

export interface CalendarEvent {
  id: string
  startsAt: string
  endsAt: string
}

/**
 * Wall-clock minutes of an instant on a local day's grid (9:00 is 540 even on a DST day); an
 * instant on a later day counts past 24:00, an earlier one before 0.
 */
export function minutesInDay(instant: string, tz: string, day: LocalDate): number {
  const at = new Date(instant)
  return daysBetween(day, localDateOf(at, tz)) * 1440 + wallTimeToMinutes(wallTimeOf(at, tz))
}

/**
 * The hours to draw: the opening hours of the days shown, widened to fit every booking, in whole
 * hours (default 9–17 when nothing is known).
 */
export function visibleHours(opening: { start: string; end: string }[], events: { startMin: number; endMin: number }[]): { from: number; to: number } {
  const starts = [...opening.map((o) => wallTimeToMinutes(o.start)), ...events.map((e) => e.startMin)]
  const ends = [...opening.map((o) => wallTimeToMinutes(o.end)), ...events.map((e) => e.endMin)]
  if (!starts.length) return { from: 9, to: 17 }
  const from = Math.max(0, Math.floor(Math.min(...starts) / 60))
  const to = Math.min(24, Math.max(from + 1, Math.ceil(Math.max(...ends) / 60)))
  return { from, to }
}

/**
 * Side-by-side lanes for overlapping events (week view mixes staff): each event gets a lane and
 * the number of lanes in its overlap group, so it can take 1/lanes of the column.
 */
export function assignLanes<T extends { startMin: number; endMin: number }>(events: T[]): (T & { lane: number; lanes: number })[] {
  const sorted = [...events].sort((a, b) => a.startMin - b.startMin || b.endMin - a.endMin)
  const out: (T & { lane: number; lanes: number })[] = []
  let group: (T & { lane: number; lanes: number })[] = []
  let groupEnd = -Infinity
  const close = () => {
    const lanes = Math.max(1, ...group.map((g) => g.lane + 1))
    for (const g of group) g.lanes = lanes
    out.push(...group)
    group = []
  }
  for (const e of sorted) {
    if (e.startMin >= groupEnd && group.length) close()
    const taken = new Set(group.filter((g) => g.endMin > e.startMin).map((g) => g.lane))
    let lane = 0
    while (taken.has(lane)) lane++
    group.push({ ...e, lane, lanes: 1 })
    groupEnd = Math.max(groupEnd === -Infinity ? e.endMin : groupEnd, e.endMin)
  }
  if (group.length) close()
  return out
}
