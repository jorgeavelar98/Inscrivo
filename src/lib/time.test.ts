import { describe, expect, it } from 'vitest'
import { formatDayRange } from './time'

describe('formatDayRange', () => {
  it('shows one day, or a range, without shifting local dates', () => {
    expect(formatDayRange('2026-12-24', '2026-12-24', 'en-US')).toBe('Thu, Dec 24')
    expect(formatDayRange('2026-12-24', '2026-12-26', 'en-US')).toBe('Thu, Dec 24 – Sat, Dec 26')
    expect(formatDayRange('2026-12-31', '2027-01-02', 'es')).toContain('31')
  })
})
