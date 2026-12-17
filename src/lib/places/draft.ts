/**
 * Google Places (New) payload -> a business draft the operator reviews and edits before
 * creating anything (see src/lib/ops/onboard.ts). Pure and tested against recorded fixtures, no
 * network: src/lib/places/client.ts is the only caller that talks to Google. Every guess here
 * (vertical, industry, timezone, address parts) is a starting point, not a fact — the operator's
 * own choice in the UI always wins over what this infers.
 */
import type { Address } from '@/lib/site/schema'
import type { Vertical } from '@/lib/businesses/model'
import { DEFAULT_TIMEZONE, SUPPORTED_TIMEZONES } from '@/lib/time'

export interface PlaceOpenTime {
  day: number
  hour: number
  minute: number
}
export interface PlacePeriod {
  open: PlaceOpenTime
  close?: PlaceOpenTime
}
export interface PlaceReview {
  authorAttribution?: { displayName?: string }
  rating?: number
  text?: { text?: string }
  publishTime?: string
  googleMapsUri?: string | null
}
export interface PlaceDetails {
  id: string
  displayName?: { text?: string }
  formattedAddress?: string
  nationalPhoneNumber?: string
  websiteUri?: string
  rating?: number
  userRatingCount?: number
  types?: string[]
  regularOpeningHours?: { periods?: PlacePeriod[] }
  reviews?: PlaceReview[]
}

export interface DraftHours {
  weekday: number
  start: string
  end: string
}
export interface DraftReview {
  author: string
  rating: number
  text: string
  source: 'Google'
  date: string
  url: string | null
}
export interface DraftRating {
  platform: 'google'
  rating: number
  reviewCount: number
  url: string | null
}
export interface BusinessDraft {
  placeId: string
  name: string
  vertical: Vertical
  industry: string | null
  timezone: string
  phone: string | null
  website: string | null
  address: Address
  hours: DraftHours[]
  reviews: DraftReview[]
  rating: DraftRating | null
}

/** A business type -> the vertical it maps to in `VERTICAL_TEMPLATES` (see businesses/templates.ts). */
const VERTICAL_BY_TYPE: Record<string, Vertical> = {
  restaurant: 'food', bakery: 'food', cafe: 'food', meal_takeaway: 'food', meal_delivery: 'food',
  coffee_shop: 'food', dessert_shop: 'food', candy_store: 'food', food_court: 'food',
  hair_salon: 'beauty', nail_salon: 'beauty', beauty_salon: 'beauty', spa: 'beauty',
  barber_shop: 'beauty', hair_care: 'beauty', massage: 'beauty', tanning_studio: 'beauty',
  roofing_contractor: 'services', plumber: 'services', electrician: 'services', painter: 'services',
  general_contractor: 'services', locksmith: 'services', moving_company: 'services',
  real_estate_agency: 'services', accounting: 'services', lawyer: 'services', consultant: 'services',
  photographer: 'services', florist: 'services',
}

/** Shown as the business's industry/cuisine on Content → Industry, when a type matches. */
const LABEL_BY_TYPE: Record<string, string> = {
  italian_restaurant: 'Italian', mexican_restaurant: 'Mexican', chinese_restaurant: 'Chinese',
  japanese_restaurant: 'Japanese', pizza_restaurant: 'Pizza', bakery: 'Bakery', cafe: 'Cafe',
  coffee_shop: 'Coffee shop', hair_salon: 'Hair salon', nail_salon: 'Nail salon',
  beauty_salon: 'Beauty salon', spa: 'Spa', barber_shop: 'Barber shop', massage: 'Massage',
  roofing_contractor: 'Roofing', plumber: 'Plumbing', electrician: 'Electrical',
  painter: 'Painting', general_contractor: 'General contracting', locksmith: 'Locksmith',
  moving_company: 'Moving', real_estate_agency: 'Real estate', accounting: 'Accounting',
  lawyer: 'Legal', photographer: 'Photography', florist: 'Florist',
}

export function guessVertical(types: readonly string[]): Vertical {
  for (const type of types) {
    const vertical = VERTICAL_BY_TYPE[type]
    if (vertical) return vertical
  }
  return 'other'
}

export function guessIndustry(types: readonly string[]): string | null {
  for (const type of types) {
    const label = LABEL_BY_TYPE[type]
    if (label) return label
  }
  return null
}

/** A handful of US states mapped to one of SUPPORTED_TIMEZONES; everything else keeps the default. */
const TIMEZONE_BY_STATE: Record<string, string> = {
  CA: 'America/Los_Angeles', OR: 'America/Los_Angeles', WA: 'America/Los_Angeles', NV: 'America/Los_Angeles',
  AZ: 'America/Phoenix',
  CO: 'America/Denver', UT: 'America/Denver', NM: 'America/Denver', MT: 'America/Denver', WY: 'America/Denver', ID: 'America/Denver',
  TX: 'America/Chicago', IL: 'America/Chicago', MN: 'America/Chicago', WI: 'America/Chicago', MO: 'America/Chicago',
  LA: 'America/Chicago', OK: 'America/Chicago', KS: 'America/Chicago', NE: 'America/Chicago', IA: 'America/Chicago',
  NY: 'America/New_York', FL: 'America/New_York', GA: 'America/New_York', NC: 'America/New_York', SC: 'America/New_York',
  VA: 'America/New_York', PA: 'America/New_York', OH: 'America/New_York', MI: 'America/New_York', NJ: 'America/New_York', MA: 'America/New_York',
  AK: 'America/Anchorage', HI: 'Pacific/Honolulu', PR: 'America/Puerto_Rico',
}

export function guessTimezone(state: string | null): string {
  if (!state) return DEFAULT_TIMEZONE
  const guess = TIMEZONE_BY_STATE[state.toUpperCase()]
  return guess && SUPPORTED_TIMEZONES.some((t) => t.value === guess) ? guess : DEFAULT_TIMEZONE
}

/**
 * A best-effort split of "123 Main St, City, ST 12345, USA" into our address fields. Anything
 * that doesn't match this common US shape keeps the whole string in line1, left for the operator
 * to fix on the Content tab — the draft is never blocked on this.
 */
export function parseUsAddress(formatted: string | undefined): Address {
  const empty: Address = { line1: null, line2: null, city: null, state: null, postalCode: null, country: 'US' }
  if (!formatted) return empty
  const match = formatted.match(/^(.+?),\s*([^,]+?),\s*([A-Z]{2})\s*(\d{5}(?:-\d{4})?)?,?\s*(USA|US)?$/)
  if (!match) return { ...empty, line1: formatted.slice(0, 200) }
  const [, line1, city, state, postalCode] = match
  return { line1: line1.slice(0, 200), line2: null, city: city.slice(0, 100), state, postalCode: postalCode ?? null, country: 'US' }
}

function pad(n: number): string {
  return n.toString().padStart(2, '0')
}

/** One row per opening period; closed days simply get no row (matches the onboarding template's shape). */
export function mapHours(periods: readonly PlacePeriod[] | undefined): DraftHours[] {
  if (!periods) return []
  return periods.flatMap((p) => {
    if (!p.close) return [] // "always open" periods aren't representable in weekly hours; skip, let the operator set it
    // An overnight close (next day) is clamped to the same day's end, rather than spilling into tomorrow
    const end = p.close.day === p.open.day ? p.close : { hour: 23, minute: 59 }
    return [{ weekday: p.open.day, start: `${pad(p.open.hour)}:${pad(p.open.minute)}`, end: `${pad(end.hour)}:${pad(end.minute)}` }]
  })
}

export function mapReviews(reviews: readonly PlaceReview[] | undefined): DraftReview[] {
  return (reviews ?? []).flatMap((r) => {
    const text = r.text?.text?.trim()
    const author = r.authorAttribution?.displayName?.trim()
    if (!text || !author || !r.rating) return []
    return [{ author: author.slice(0, 80), rating: Math.min(5, Math.max(1, Math.round(r.rating))), text: text.slice(0, 2000), source: 'Google' as const, date: r.publishTime?.slice(0, 10) ?? '', url: r.googleMapsUri ?? null }]
  })
}

export function placeToDraft(place: PlaceDetails): BusinessDraft {
  const types = place.types ?? []
  const address = parseUsAddress(place.formattedAddress)
  return {
    placeId: place.id,
    name: place.displayName?.text?.trim() || 'Untitled business',
    vertical: guessVertical(types),
    industry: guessIndustry(types),
    timezone: guessTimezone(address.state),
    phone: place.nationalPhoneNumber ?? null,
    website: place.websiteUri ?? null,
    address,
    hours: mapHours(place.regularOpeningHours?.periods),
    reviews: mapReviews(place.reviews),
    rating: place.rating && place.userRatingCount ? { platform: 'google', rating: place.rating, reviewCount: place.userRatingCount, url: null } : null,
  }
}
