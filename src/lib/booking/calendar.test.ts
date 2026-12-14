import { describe, expect, it } from 'vitest'
import { assignLanes, minutesInDay, visibleHours } from './calendar'

const LA = 'America/Los_Angeles'

describe('calendar geometry', () => {
  it('places times on the wall-clock grid, DST days included', () => {
    expect(minutesInDay('2026-12-14T18:00:00Z', LA, '2026-12-14')).toBe(600)
    // 9:00 on the spring-forward day is still 540, though only 8 hours have passed since midnight
    expect(minutesInDay('2027-03-14T16:00:00Z', LA, '2027-03-14')).toBe(540)
    expect(minutesInDay('2027-11-07T17:00:00Z', LA, '2027-11-07')).toBe(540)
    // An end after midnight runs past 24:00
    expect(minutesInDay('2026-12-15T08:30:00Z', LA, '2026-12-14')).toBe(1470)
  })

  it('draws the opening hours, widened to fit bookings', () => {
    expect(visibleHours([{ start: '09:00', end: '18:00' }], [])).toEqual({ from: 9, to: 18 })
    expect(visibleHours([{ start: '09:30', end: '17:15' }], [{ startMin: 480, endMin: 1200 }])).toEqual({ from: 8, to: 20 })
    expect(visibleHours([], [])).toEqual({ from: 9, to: 17 })
    expect(visibleHours([{ start: '00:00', end: '24:00' }], [])).toEqual({ from: 0, to: 24 })
  })

  it('splits overlapping events into lanes, and back to one lane after a gap', () => {
    const out = assignLanes([
      { id: 'a', startMin: 540, endMin: 600 },
      { id: 'b', startMin: 570, endMin: 630 },
      { id: 'c', startMin: 600, endMin: 660 },
      { id: 'd', startMin: 700, endMin: 760 },
    ])
    const by = Object.fromEntries(out.map((e) => [e.id, [e.lane, e.lanes]]))
    expect(by).toEqual({ a: [0, 2], b: [1, 2], c: [0, 2], d: [0, 1] })
  })
})
