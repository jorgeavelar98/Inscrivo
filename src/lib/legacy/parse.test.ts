import { describe, expect, it } from 'vitest'
import { dollarsToCents, hoursRow, parseLegacyPrice, parseUsAddress, parseWallTime, socialUrl, stableUuid, toE164, weekdayFromName } from './parse'

describe('parseLegacyPrice', () => {
  // Every price string in the three legacy InscrivoSites configs, plus edge cases
  it.each([
    ['$7.50', 'fixed', 750, null],
    ['$6.00', 'fixed', 600, null],
    ['$70', 'fixed', 7000, null],
    ['From $50', 'starting_at', 5000, null],
    ['From $60', 'starting_at', 6000, null],
    ['$24 / dozen', 'fixed', 2400, '$24 / dozen'],
    ['From $45 / dozen', 'starting_at', 4500, 'From $45 / dozen'],
    ['$45 – $60', 'starting_at', 4500, '$45 – $60'],
    ['$1,250', 'fixed', 125000, null],
    ['Starting at $99.9', 'starting_at', 9990, null],
    ['$50+', 'starting_at', 5000, null],
    ['Desde $30', 'starting_at', 3000, null],
    ['25', 'fixed', 2500, null],
    ['Free', 'free', 0, null],
    ['$0', 'free', 0, null],
    ['Custom quote', 'quote', null, null],
    ['Call for pricing', 'quote', null, null],
    ['', 'quote', null, null],
  ] as const)('%s', (text, priceType, priceCents, note) => {
    expect(parseLegacyPrice(text)).toEqual({ priceType, priceCents, note })
  })

  it('treats null as a quote', () => {
    expect(parseLegacyPrice(null)).toEqual({ priceType: 'quote', priceCents: null, note: null })
  })

  it('ignores numbers that are part of words or percentages', () => {
    expect(parseLegacyPrice('Ask about 10% off').priceType).toBe('quote')
  })
})

describe('dollarsToCents', () => {
  it('converts floats without rounding errors', () => {
    expect(dollarsToCents(7.5)).toBe(750)
    expect(dollarsToCents(0.1 + 0.2)).toBe(30)
    expect(dollarsToCents('12')).toBe(1200)
    expect(dollarsToCents(null)).toBeNull()
    expect(dollarsToCents('abc')).toBeNull()
  })
})

describe('times and days', () => {
  it.each([
    ['7:00 AM', '07:00'],
    ['8:00 PM', '20:00'],
    ['12:00 PM', '12:00'],
    ['12:30 AM', '00:30'],
    ['7am', '07:00'],
    ['6:30 p.m.', '18:30'],
    ['0900', '09:00'],
    ['1700', '17:00'],
    ['19:45', '19:45'],
    ['24:00', '23:59'],
    ['Closed', null],
    ['13:00 PM', null],
    [null, null],
  ])('%s -> %s', (text, expected) => expect(parseWallTime(text)).toBe(expected))

  it('reads weekday names', () => {
    expect(weekdayFromName('Monday')).toBe(1)
    expect(weekdayFromName('SUNDAY')).toBe(0)
    expect(weekdayFromName('sat')).toBe(6)
    expect(weekdayFromName('xx')).toBeNull()
  })

  it('builds hours rows and skips closed days', () => {
    expect(hoursRow('Saturday', '8:00 AM', '4:00 PM')).toEqual({ weekday: 6, start: '08:00', end: '16:00' })
    expect(hoursRow('Sunday', 'Closed', null)).toBeNull()
    expect(hoursRow('Friday', '8:00 PM', '2:00 AM')).toEqual({ weekday: 5, start: '20:00', end: '23:59' })
  })
})

describe('parseUsAddress', () => {
  it('splits street, city, state and ZIP', () => {
    expect(parseUsAddress('989 105th Ave, Oakland, CA 94603')).toMatchObject({ line1: '989 105th Ave', line2: null, city: 'Oakland', state: 'CA', postalCode: '94603' })
    expect(parseUsAddress('1101 Marina Village Pkwy, Ste 201, Alameda, CA 94501')).toMatchObject({ line1: '1101 Marina Village Pkwy', line2: 'Ste 201', city: 'Alameda', postalCode: '94501' })
  })
  it('handles a city-only address', () => {
    expect(parseUsAddress('Oakland, CA')).toMatchObject({ line1: null, city: 'Oakland', state: 'CA', postalCode: null })
  })
  it('keeps text it cannot place', () => {
    expect(parseUsAddress('Somewhere nice')).toMatchObject({ line1: 'Somewhere nice', city: null })
    expect(parseUsAddress('')).toMatchObject({ line1: null, country: 'US' })
  })
})

describe('toE164', () => {
  it('normalizes US numbers', () => {
    expect(toE164('(555) 010-2030')).toBe('+15550102030')
    expect(toE164('1-555-010-2030')).toBe('+15550102030')
    expect(toE164('+52 55 1234 5678')).toBe('+525512345678')
    expect(toE164('12345')).toBeNull()
    expect(toE164(null)).toBeNull()
  })
})

describe('stableUuid', () => {
  it('is deterministic, distinct per input and a valid v5 UUID', () => {
    const a = stableUuid('biz', 'item', 'Cake')
    expect(a).toBe(stableUuid('biz', 'item', 'Cake'))
    expect(a).not.toBe(stableUuid('biz', 'item', 'Cakes'))
    // Separator-safe: ("a", "bc") differs from ("ab", "c")
    expect(stableUuid('a', 'bc')).not.toBe(stableUuid('ab', 'c'))
    expect(a).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-5[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/)
  })
})

describe('socialUrl', () => {
  it('turns handles and bare domains into URLs', () => {
    expect(socialUrl('simplycheesekake', 'instagram')).toBe('https://www.instagram.com/simplycheesekake')
    expect(socialUrl('@shop', 'tiktok')).toBe('https://www.tiktok.com/@shop')
    expect(socialUrl('linktr.ee/shop')).toBe('https://linktr.ee/shop')
    expect(socialUrl('https://x.com/a')).toBe('https://x.com/a')
    expect(socialUrl('not a url')).toBeNull()
  })
})
