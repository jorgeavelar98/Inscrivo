/**
 * schema.org JSON-LD for a tenant site's layout: the business as a LocalBusiness (or the closest
 * subtype, picked from its vertical and free-text industry), with address, contact, opening hours,
 * price range, aggregate rating and social profiles. Pure (model.test-style tests next to it).
 */
import type { WeeklyHoursRow } from '@/lib/availability/appointments'
import type { Business } from '@/lib/businesses/model'
import { byWeekOrder } from '@/lib/hours/model'

/** First match wins; checked against the lowercased industry. */
const INDUSTRY_TYPES: [RegExp, string][] = [
  [/roof/, 'RoofingContractor'],
  [/plumb/, 'Plumber'],
  [/electric/, 'Electrician'],
  [/hvac|heating|air condition/, 'HVACBusiness'],
  [/paint/, 'HousePainter'],
  [/lock ?smith/, 'Locksmith'],
  [/contractor|construction|remodel/, 'GeneralContractor'],
  [/bak|pastr|cake/, 'Bakery'],
  [/caf[eé]|coffee/, 'CafeOrCoffeeShop'],
  [/restaurant|taco|pizza|grill|kitchen/, 'Restaurant'],
  [/nail/, 'NailSalon'],
  [/barber|hair/, 'HairSalon'],
  [/spa\b|massage/, 'DaySpa'],
  [/tattoo/, 'TattooParlor'],
]

const VERTICAL_TYPES: Record<Business['vertical'], string> = {
  food: 'FoodEstablishment',
  beauty: 'BeautySalon',
  services: 'HomeAndConstructionBusiness',
  other: 'LocalBusiness',
}

export function schemaTypeFor(vertical: Business['vertical'], industry: string | null): string {
  const text = industry?.toLowerCase() ?? ''
  return INDUSTRY_TYPES.find(([re]) => re.test(text))?.[1] ?? VERTICAL_TYPES[vertical]
}

const DAY_NAMES = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday']

/** One spec per distinct range, listing every day that has it ('24:00' becomes '23:59'). */
export function openingHoursSpecification(hours: WeeklyHoursRow[]) {
  const byRange = new Map<string, number[]>()
  for (const h of hours) {
    const key = `${h.start}-${h.end}`
    byRange.set(key, [...(byRange.get(key) ?? []), h.weekday])
  }
  return [...byRange].map(([key, days]) => {
    const [opens, closes] = key.split('-')
    return {
      '@type': 'OpeningHoursSpecification',
      dayOfWeek: [...new Set(days)].sort(byWeekOrder).map((d) => DAY_NAMES[d]),
      opens,
      closes: closes === '24:00' ? '23:59' : closes,
    }
  })
}

export interface StructuredDataInput {
  business: Pick<Business, 'name' | 'vertical' | 'industry' | 'contact' | 'address' | 'site'>
  /** The site's canonical home URL */
  url: string
  hours: WeeklyHoursRow[]
  logoUrl: string | null
  imageUrl: string | null
}

type JsonLd = Record<string, unknown>

/** Drops null, undefined, empty strings, empty arrays and empty objects, so the output stays clean. */
function compact(value: JsonLd): JsonLd {
  return Object.fromEntries(
    Object.entries(value).filter(([, v]) => {
      if (v === null || v === undefined || v === '') return false
      if (Array.isArray(v)) return v.length > 0
      if (typeof v === 'object') return Object.keys(v).length > 0
      return true
    }),
  )
}

export function localBusinessJsonLd({ business, url, hours, logoUrl, imageUrl }: StructuredDataInput): JsonLd {
  const { site, address, contact } = business
  // The rating with the most reviews speaks for the business; ratings with none say nothing
  const rating = [...site.ratings].filter((r) => r.reviewCount > 0).sort((a, b) => b.reviewCount - a.reviewCount)[0]
  const hasAddress = Boolean(address.line1 || address.city)
  return compact({
    '@context': 'https://schema.org',
    '@type': schemaTypeFor(business.vertical, business.industry),
    name: business.name,
    url,
    description: site.seo.description ?? site.description ?? site.tagline,
    telephone: contact.phone,
    email: contact.email,
    logo: logoUrl,
    image: imageUrl ?? logoUrl,
    priceRange: site.priceRange,
    foundingDate: site.foundedYear ? String(site.foundedYear) : null,
    address: hasAddress
      ? compact({
          '@type': 'PostalAddress',
          streetAddress: [address.line1, address.line2].filter(Boolean).join(', '),
          addressLocality: address.city,
          addressRegion: address.state,
          postalCode: address.postalCode,
          addressCountry: address.country,
        })
      : null,
    areaServed: site.serviceArea,
    openingHoursSpecification: openingHoursSpecification(hours),
    aggregateRating: rating
      ? { '@type': 'AggregateRating', ratingValue: rating.rating, reviewCount: rating.reviewCount, bestRating: 5 }
      : null,
    sameAs: Object.values(site.social).filter((link): link is string => Boolean(link) && /^https?:\/\//.test(link!)),
  })
}

/**
 * JSON for a <script type="application/ld+json">: `<` is escaped so owner-written text can't
 * close the script tag (the Next JSON-LD guide's recommendation).
 */
export function jsonLdScript(data: JsonLd): string {
  return JSON.stringify(data).replace(/</g, '\\u003c')
}
