import { describe, expect, it } from 'vitest'
import { addressSchema, contactSchema, isGoogleMapsEmbed, parseSite } from './schema'
import { jsonLdScript, localBusinessJsonLd, openingHoursSpecification, schemaTypeFor } from './structured-data'

const business = (overrides: Record<string, unknown> = {}, site: unknown = {}) => ({
  name: 'Arsenal Roofing',
  vertical: 'services' as const,
  industry: 'Roofing',
  contact: contactSchema.parse({ phone: '(480) 555-0100', email: null }),
  address: addressSchema.parse({ line1: '1 Main St', city: 'Mesa', state: 'AZ', postalCode: '85201' }),
  site: parseSite(site),
  ...overrides,
})

describe('schemaTypeFor', () => {
  it('picks a subtype from the industry, else the vertical', () => {
    expect(schemaTypeFor('services', 'Roofing & exteriors')).toBe('RoofingContractor')
    expect(schemaTypeFor('food', 'Home bakery')).toBe('Bakery')
    expect(schemaTypeFor('beauty', 'Nail salon')).toBe('NailSalon')
    expect(schemaTypeFor('beauty', null)).toBe('BeautySalon')
    expect(schemaTypeFor('food', 'Catering')).toBe('FoodEstablishment')
    expect(schemaTypeFor('other', 'Pet sitting')).toBe('LocalBusiness')
  })
})

describe('openingHoursSpecification', () => {
  it('groups days that share a range, Monday first, and maps midnight to 23:59', () => {
    expect(
      openingHoursSpecification([
        { weekday: 0, start: '10:00', end: '14:00' },
        { weekday: 1, start: '09:00', end: '17:00' },
        { weekday: 2, start: '09:00', end: '17:00' },
        { weekday: 5, start: '18:00', end: '24:00' },
      ]),
    ).toEqual([
      { '@type': 'OpeningHoursSpecification', dayOfWeek: ['Sunday'], opens: '10:00', closes: '14:00' },
      { '@type': 'OpeningHoursSpecification', dayOfWeek: ['Monday', 'Tuesday'], opens: '09:00', closes: '17:00' },
      { '@type': 'OpeningHoursSpecification', dayOfWeek: ['Friday'], opens: '18:00', closes: '23:59' },
    ])
  })
})

describe('localBusinessJsonLd', () => {
  it('describes the business and leaves out what it lacks', () => {
    const ld = localBusinessJsonLd({ business: business(), url: 'https://arsenal.example/', hours: [], logoUrl: null, imageUrl: null })
    expect(ld).toEqual({
      '@context': 'https://schema.org',
      '@type': 'RoofingContractor',
      name: 'Arsenal Roofing',
      url: 'https://arsenal.example/',
      telephone: '(480) 555-0100',
      address: { '@type': 'PostalAddress', streetAddress: '1 Main St', addressLocality: 'Mesa', addressRegion: 'AZ', postalCode: '85201', addressCountry: 'US' },
    })
  })

  it('adds rating, price range, social links and images', () => {
    const ld = localBusinessJsonLd({
      business: business({}, {
        priceRange: '$$',
        ratings: [
          { platform: 'yelp', rating: 4.5, reviewCount: 12 },
          { platform: 'google', rating: 4.8, reviewCount: 37 },
          { platform: 'tripadvisor', rating: 5, reviewCount: 0 },
        ],
        social: { instagram: 'https://instagram.com/arsenal', facebook: 'https://facebook.com/arsenal' },
        serviceArea: ['Mesa', 'Gilbert'],
      }),
      url: 'https://arsenal.example/',
      hours: [],
      logoUrl: 'https://cdn.example/logo.png',
      imageUrl: null,
    })
    expect(ld).toMatchObject({
      priceRange: '$$',
      aggregateRating: { '@type': 'AggregateRating', ratingValue: 4.8, reviewCount: 37, bestRating: 5 },
      sameAs: ['https://instagram.com/arsenal', 'https://facebook.com/arsenal'],
      areaServed: ['Mesa', 'Gilbert'],
      logo: 'https://cdn.example/logo.png',
      image: 'https://cdn.example/logo.png',
    })
  })

  it('omits the address when there is none', () => {
    const ld = localBusinessJsonLd({ business: business({ address: addressSchema.parse({}) }), url: 'https://x.example/', hours: [], logoUrl: null, imageUrl: null })
    expect(ld).not.toHaveProperty('address')
  })
})

describe('jsonLdScript', () => {
  it('escapes < so owner text cannot close the script tag', () => {
    expect(jsonLdScript({ name: '</script><script>alert(1)</script>' })).not.toContain('<')
  })
})

describe('isGoogleMapsEmbed', () => {
  it('accepts Google Maps embed links only', () => {
    expect(isGoogleMapsEmbed('https://www.google.com/maps/embed?pb=!1m18')).toBe(true)
    expect(isGoogleMapsEmbed('https://maps.google.com/maps?q=Mesa&output=embed')).toBe(true)
    expect(isGoogleMapsEmbed('http://www.google.com/maps/embed?pb=x')).toBe(false)
    expect(isGoogleMapsEmbed('https://www.google.com/maps/place/Mesa')).toBe(false)
    expect(isGoogleMapsEmbed('https://evil.example/maps/embed')).toBe(false)
    expect(isGoogleMapsEmbed('javascript:alert(1)')).toBe(false)
  })
})
