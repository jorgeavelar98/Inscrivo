import { describe, expect, it } from 'vitest'
import { guessIndustry, guessTimezone, guessVertical, mapHours, mapReviews, parseUsAddress, placeToDraft, type PlaceDetails } from './draft'

describe('guessVertical', () => {
  it('maps a known type to its vertical', () => {
    expect(guessVertical(['italian_restaurant', 'restaurant', 'food'])).toBe('food')
    expect(guessVertical(['nail_salon', 'beauty_salon'])).toBe('beauty')
    expect(guessVertical(['roofing_contractor', 'general_contractor'])).toBe('services')
  })

  it('falls back to other for an unrecognized type', () => {
    expect(guessVertical(['point_of_interest', 'establishment'])).toBe('other')
    expect(guessVertical([])).toBe('other')
  })
})

describe('guessIndustry', () => {
  it('labels a known type', () => {
    expect(guessIndustry(['italian_restaurant', 'restaurant'])).toBe('Italian')
    expect(guessIndustry(['roofing_contractor'])).toBe('Roofing')
  })

  it('is null without a known type', () => {
    expect(guessIndustry(['point_of_interest'])).toBeNull()
  })
})

describe('guessTimezone', () => {
  it('maps a known state', () => {
    expect(guessTimezone('CA')).toBe('America/Los_Angeles')
    expect(guessTimezone('ny')).toBe('America/New_York')
    expect(guessTimezone('AZ')).toBe('America/Phoenix')
  })

  it('defaults for an unknown or missing state', () => {
    expect(guessTimezone(null)).toBe('America/Los_Angeles')
    expect(guessTimezone('ZZ')).toBe('America/Los_Angeles')
  })
})

describe('parseUsAddress', () => {
  it('splits a typical formatted US address', () => {
    expect(parseUsAddress('123 Main St, Santa Ana, CA 92701, USA')).toEqual({
      line1: '123 Main St', line2: null, city: 'Santa Ana', state: 'CA', postalCode: '92701', country: 'US',
    })
  })

  it('handles a zip+4 and no country suffix', () => {
    expect(parseUsAddress('456 Oak Ave, Portland, OR 97201-1234')).toMatchObject({ line1: '456 Oak Ave', city: 'Portland', state: 'OR', postalCode: '97201-1234' })
  })

  it('keeps the whole string in line1 when the shape doesn’t match, rather than losing it', () => {
    expect(parseUsAddress('Somewhere unusual')).toEqual({ line1: 'Somewhere unusual', line2: null, city: null, state: null, postalCode: null, country: 'US' })
  })

  it('is empty, not throwing, without an address at all', () => {
    expect(parseUsAddress(undefined)).toEqual({ line1: null, line2: null, city: null, state: null, postalCode: null, country: 'US' })
  })
})

describe('mapHours', () => {
  it('turns one open/close period into one row, Google’s weekday numbering unchanged', () => {
    expect(mapHours([{ open: { day: 2, hour: 9, minute: 0 }, close: { day: 2, hour: 17, minute: 30 } }])).toEqual([{ weekday: 2, start: '09:00', end: '17:30' }])
  })

  it('clamps an overnight close to the same day, instead of spilling into tomorrow', () => {
    expect(mapHours([{ open: { day: 5, hour: 18, minute: 0 }, close: { day: 6, hour: 2, minute: 0 } }])).toEqual([{ weekday: 5, start: '18:00', end: '23:59' }])
  })

  it('skips a period with no close time (always open) rather than guessing one', () => {
    expect(mapHours([{ open: { day: 0, hour: 0, minute: 0 } }])).toEqual([])
  })

  it('is empty without opening hours at all', () => {
    expect(mapHours(undefined)).toEqual([])
  })
})

describe('mapReviews', () => {
  it('maps a review with everything needed', () => {
    expect(mapReviews([{ authorAttribution: { displayName: 'Maria G.' }, rating: 5, text: { text: 'Loved it!' }, publishTime: '2026-10-01T12:00:00Z', googleMapsUri: 'https://maps.google.com/x' }])).toEqual([
      { author: 'Maria G.', rating: 5, text: 'Loved it!', source: 'Google', date: '2026-10-01', url: 'https://maps.google.com/x' },
    ])
  })

  it('drops a review missing text, an author or a rating, rather than storing a blank one', () => {
    expect(mapReviews([{ authorAttribution: { displayName: 'No text' }, rating: 5 }, { rating: 4, text: { text: 'No author' } }, { authorAttribution: { displayName: 'No rating' }, text: { text: 'hi' } }])).toEqual([])
  })

  it('clamps an out-of-range rating instead of storing it as-is', () => {
    expect(mapReviews([{ authorAttribution: { displayName: 'A' }, rating: 0.4, text: { text: 'ok' } }])[0].rating).toBe(1)
  })

  it('is empty without reviews', () => {
    expect(mapReviews(undefined)).toEqual([])
  })
})

describe('placeToDraft', () => {
  const PLACE: PlaceDetails = {
    id: 'ChIJ_test_place_id',
    displayName: { text: 'Test Nails & Spa' },
    formattedAddress: '123 Main St, Santa Ana, CA 92701, USA',
    nationalPhoneNumber: '(555) 010-2030',
    websiteUri: 'https://testnails.example.com',
    rating: 4.8,
    userRatingCount: 212,
    types: ['nail_salon', 'beauty_salon', 'point_of_interest'],
    regularOpeningHours: { periods: [{ open: { day: 2, hour: 9, minute: 0 }, close: { day: 2, hour: 18, minute: 0 } }] },
    reviews: [{ authorAttribution: { displayName: 'Maria G.' }, rating: 5, text: { text: 'Best gel manicure!' }, publishTime: '2026-10-01T00:00:00Z', googleMapsUri: null }],
  }

  it('combines every field into one draft', () => {
    expect(placeToDraft(PLACE)).toEqual({
      placeId: 'ChIJ_test_place_id',
      name: 'Test Nails & Spa',
      vertical: 'beauty',
      industry: 'Nail salon',
      timezone: 'America/Los_Angeles',
      phone: '(555) 010-2030',
      website: 'https://testnails.example.com',
      address: { line1: '123 Main St', line2: null, city: 'Santa Ana', state: 'CA', postalCode: '92701', country: 'US' },
      hours: [{ weekday: 2, start: '09:00', end: '18:00' }],
      reviews: [{ author: 'Maria G.', rating: 5, text: 'Best gel manicure!', source: 'Google', date: '2026-10-01', url: null }],
      rating: { platform: 'google', rating: 4.8, reviewCount: 212, url: null },
    })
  })

  it('falls back to a placeholder name rather than an empty one', () => {
    expect(placeToDraft({ id: 'x' }).name).toBe('Untitled business')
  })

  it('has no rating without both a score and a count', () => {
    expect(placeToDraft({ id: 'x', rating: 4.5 }).rating).toBeNull()
    expect(placeToDraft({ id: 'x', userRatingCount: 10 }).rating).toBeNull()
  })
})
