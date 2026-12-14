import { describe, expect, it } from 'vitest'
import { buildIcs } from './ics'

describe('buildIcs', () => {
  it('writes a valid calendar with escaped text and UTC times', () => {
    const ics = buildIcs([{
      uid: 'b1@inscrivo',
      start: new Date('2027-03-09T17:00:00Z'),
      end: new Date('2027-03-09T18:00:00Z'),
      summary: 'Gel manicure, coffin; with art',
      updatedAt: new Date('2027-03-01T00:00:00Z'),
    }], { name: 'Test Nails' })
    expect(ics).toContain('DTSTART:20270309T170000Z')
    expect(ics).toContain('SUMMARY:Gel manicure\\, coffin\\; with art')
    expect(ics).toContain('X-WR-CALNAME:Test Nails')
    expect(ics.split('\r\n').every((l) => l.length <= 75)).toBe(true)
    expect(ics.endsWith('END:VCALENDAR\r\n')).toBe(true)
  })
})
