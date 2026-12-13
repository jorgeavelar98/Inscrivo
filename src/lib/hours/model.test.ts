import { describe, expect, it } from 'vitest'
import {
  closureFromRow,
  closureInputSchema,
  closureInterval,
  copyToWeekdays,
  emptyWeek,
  hoursIssues,
  normalizeWeek,
  rowsFromWeek,
  upcomingClosures,
  weekFromRows,
  weekHoursSchema,
  type WeekHours,
} from './model'

const tz = 'America/Phoenix'

function week(days: Record<number, [string, string][]>): WeekHours {
  return emptyWeek().map((day, weekday) => (days[weekday] ? { open: true, ranges: days[weekday].map(([start, end]) => ({ start, end })) } : day))
}

describe('weekFromRows / rowsFromWeek', () => {
  it('groups rows by weekday, sorted, and leaves other days closed', () => {
    const w = weekFromRows([
      { weekday: 2, start: '13:00:00', end: '17:00:00' },
      { weekday: 2, start: '09:00', end: '12:00' },
      { weekday: 6, start: '10:00', end: '14:00' },
    ])
    expect(w[2]).toEqual({ open: true, ranges: [{ start: '09:00', end: '12:00' }, { start: '13:00', end: '17:00' }] })
    expect(w[6].open).toBe(true)
    expect(w.filter((d) => d.open)).toHaveLength(2)
  })

  it('round-trips, drops closed days even with ranges, and sorts ranges', () => {
    const w = week({ 1: [['13:00', '17:00'], ['09:00', '12:00']], 3: [['09:00', '17:00']] })
    w[3].open = false
    expect(rowsFromWeek(w)).toEqual([
      { weekday: 1, start: '09:00', end: '12:00' },
      { weekday: 1, start: '13:00', end: '17:00' },
    ])
    expect(rowsFromWeek(weekFromRows(rowsFromWeek(w)).map((d) => d))).toEqual(rowsFromWeek(w))
  })

  it('stores an end of 00:00 as midnight (24:00)', () => {
    expect(rowsFromWeek(week({ 5: [['18:00', '00:00']] }))).toEqual([{ weekday: 5, start: '18:00', end: '24:00' }])
    // And reads it back as 00:00, which a time input can show
    expect(weekFromRows([{ weekday: 5, start: '18:00', end: '24:00:00' }])[5].ranges[0].end).toBe('00:00')
  })
})

describe('hoursIssues', () => {
  const issuesOf = (w: WeekHours) => Object.fromEntries([...hoursIssues(w)].map(([d, m]) => [d, Object.fromEntries(m)]))

  it('accepts ordinary hours, breaks, touching ranges and until-midnight', () => {
    expect(issuesOf(week({ 1: [['09:00', '12:00'], ['13:00', '17:00']], 2: [['09:00', '12:00'], ['12:00', '17:00']], 5: [['18:00', '00:00']] }))).toEqual({})
  })

  it('flags end before start, including overnight ranges', () => {
    expect(issuesOf(week({ 1: [['17:00', '09:00']], 6: [['22:00', '02:00']] }))).toEqual({ 1: { 0: 'order' }, 6: { 0: 'order' } })
    expect(issuesOf(week({ 1: [['09:00', '09:00']] }))).toEqual({ 1: { 0: 'order' } })
  })

  it('flags overlaps on the later range, whatever the input order', () => {
    expect(issuesOf(week({ 3: [['11:00', '15:00'], ['09:00', '12:00']] }))).toEqual({ 3: { 0: 'overlap' } })
  })

  it('flags open days without ranges, bad formats and too many ranges', () => {
    const w = week({ 4: [['9:00', '17:00']] })
    w[0] = { open: true, ranges: [] }
    expect(issuesOf(w)).toEqual({ 0: { [-1]: 'empty' }, 4: { 0: 'format' } })
    const many = week({ 2: [['08:00', '09:00'], ['10:00', '11:00'], ['12:00', '13:00'], ['14:00', '15:00'], ['16:00', '17:00']] })
    expect(issuesOf(many)).toEqual({ 2: { [-1]: 'tooMany' } })
  })

  it('ignores closed days', () => {
    const w = week({ 1: [['17:00', '09:00']] })
    w[1].open = false
    expect(issuesOf(w)).toEqual({})
  })
})

describe('weekHoursSchema', () => {
  it('reports issues at the range path', () => {
    const result = weekHoursSchema.safeParse(week({ 2: [['09:00', '12:00'], ['11:00', '13:00']] }))
    expect(result.success).toBe(false)
    expect(result.error?.issues.map((i) => [i.path.join('.'), i.message])).toEqual([['2.ranges.1', 'overlap']])
  })

  it('needs exactly 7 days', () => {
    expect(weekHoursSchema.safeParse(emptyWeek().slice(1)).success).toBe(false)
    expect(weekHoursSchema.safeParse(emptyWeek()).success).toBe(true)
  })
})

describe('normalizeWeek', () => {
  it('drops a closed day\'s ranges, so a blank one left there still saves', () => {
    const w = week({ 1: [['09:00', '17:00'], ['', '']] })
    w[1] = { ...w[1], open: false }
    const normalized = normalizeWeek(w)
    expect(normalized[1]).toEqual({ open: false, ranges: [] })
    expect(weekHoursSchema.safeParse(normalized).success).toBe(true)
    expect(weekHoursSchema.safeParse(w).success).toBe(false)
  })

  it('sorts open days by start, so it matches the week read back after a save', () => {
    const entered = week({ 2: [['13:00', '17:00'], ['09:00', '12:00']] })
    const stored = weekFromRows(rowsFromWeek(entered).map((r) => ({ ...r, start: `${r.start}:00`, end: `${r.end}:00` })))
    expect(normalizeWeek(entered)).toEqual(normalizeWeek(stored))
  })
})

describe('copyToWeekdays', () => {
  it('copies one day to Monday to Friday and leaves the weekend', () => {
    const w = copyToWeekdays(week({ 2: [['09:00', '12:00'], ['13:00', '17:00']], 6: [['10:00', '14:00']] }), 2)
    for (const d of [1, 2, 3, 4, 5]) expect(w[d].ranges).toHaveLength(2)
    expect(w[6].ranges).toEqual([{ start: '10:00', end: '14:00' }])
    expect(w[0].open).toBe(false)
    // Copies, not shared references
    w[1].ranges[0].start = '08:00'
    expect(w[3].ranges[0].start).toBe('09:00')
  })
})

describe('closures', () => {
  it('validates the dates and trims the reason', () => {
    expect(closureInputSchema.parse({ from: '2026-12-24', to: '2026-12-26', reason: '  Holidays ' })).toEqual({ from: '2026-12-24', to: '2026-12-26', reason: 'Holidays' })
    expect(closureInputSchema.parse({ from: '2026-12-24', to: '2026-12-24', reason: '' }).reason).toBeNull()
    expect(closureInputSchema.safeParse({ from: '2026-12-26', to: '2026-12-24' }).success).toBe(false)
    expect(closureInputSchema.safeParse({ from: '2026-01-01', to: '2027-06-01' }).success).toBe(false)
    expect(closureInputSchema.safeParse({ from: '12/24/2026', to: '2026-12-24' }).success).toBe(false)
    expect(closureInputSchema.safeParse({ from: '2026-02-30', to: '2026-03-01' }).success).toBe(false)
  })

  it('covers whole local days and reads back the same days', () => {
    const interval = closureInterval({ from: '2026-12-24', to: '2026-12-25' }, tz)
    // Phoenix is UTC-7 all year
    expect(interval).toEqual({ starts_at: '2026-12-24T07:00:00.000Z', ends_at: '2026-12-26T07:00:00.000Z' })
    expect(closureFromRow({ id: 'x', ...interval, reason: null }, tz)).toEqual({ id: 'x', from: '2026-12-24', to: '2026-12-25', reason: null })
  })

  it('handles a DST change inside the closure', () => {
    const la = 'America/Los_Angeles'
    const interval = closureInterval({ from: '2027-03-13', to: '2027-03-15' }, la)
    expect(interval.starts_at).toBe('2027-03-13T08:00:00.000Z')
    expect(interval.ends_at).toBe('2027-03-16T07:00:00.000Z')
    expect(closureFromRow({ id: 'x', ...interval, reason: null }, la)).toMatchObject({ from: '2027-03-13', to: '2027-03-15' })
  })

  it('keeps closures that end today or later, soonest first', () => {
    const c = (id: string, from: string, to: string) => ({ id, from, to, reason: null })
    expect(upcomingClosures([c('b', '2026-12-30', '2027-01-01'), c('past', '2026-12-01', '2026-12-11'), c('a', '2026-12-10', '2026-12-12')], '2026-12-12').map((x) => x.id)).toEqual(['a', 'b'])
  })
})
