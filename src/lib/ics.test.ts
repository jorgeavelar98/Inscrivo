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

  it('folds by octets without splitting a character, and carries the sequence', () => {
    const ics = buildIcs([{
      uid: 'b2@inscrivo',
      start: new Date('2027-03-09T17:00:00Z'),
      end: new Date('2027-03-09T18:00:00Z'),
      summary: `Manicura · ${'José Ñúñez '.repeat(8)}`,
      sequence: 3,
    }], { refreshMinutes: 60 })
    const enc = new TextEncoder()
    const lines = ics.split('\r\n')
    expect(lines.every((l) => enc.encode(l).length <= 75)).toBe(true)
    expect(lines.some((l) => l.includes('\uFFFD'))).toBe(false)
    // Unfolded, the text is whole again
    expect(ics.replace(/\r\n /g, '')).toContain(`SUMMARY:Manicura · ${'José Ñúñez '.repeat(8)}`)
    expect(ics).toContain('SEQUENCE:3')
    expect(ics).toContain('REFRESH-INTERVAL;VALUE=DURATION:PT60M')
  })
})
