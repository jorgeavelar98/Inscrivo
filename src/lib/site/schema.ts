/**
 * Mini-site content (businesses.site), ported from InscrivoSites' ClientConfig. Every section is
 * optional and renders only when it has content. Images are paths in the business-media bucket.
 */
import { z } from 'zod'

/**
 * What people type for a web address ("www.joesnails.com", "joesnails.com/menu") gets `https://`;
 * anything that already names a scheme is left alone, so it is checked as typed (and refused when it
 * isn't http or https). Exported for the places that read a website from outside the site editor.
 */
export function withProtocol(value: string): string {
  const text = value.trim()
  return /^[a-z][a-z0-9+.-]*:/i.test(text) || !/^[^\s/]+\.[^\s/]+/.test(text) ? text : `https://${text}`
}

/** Web links only: these become hrefs on the tenant site, so `javascript:` and other schemes are refused */
const url = z.preprocess((v) => (typeof v === 'string' ? withProtocol(v) : v), z.url({ protocol: /^https?$/ }).max(500))
const optionalText = (max: number) => z.string().max(max).nullable().default(null)

export const SOCIAL_PLATFORMS = ['instagram', 'facebook', 'tiktok', 'yelp', 'google', 'whatsapp', 'linktree', 'website'] as const
export type SocialPlatform = (typeof SOCIAL_PLATFORMS)[number]
/** Brand names, not translated ('website' is the one generic entry) */
export const SOCIAL_LABELS: Record<SocialPlatform, string> = {
  instagram: 'Instagram', facebook: 'Facebook', tiktok: 'TikTok', yelp: 'Yelp', google: 'Google', whatsapp: 'WhatsApp', linktree: 'Linktree', website: 'Website',
}

/** Where customers can order online. `online` is the business's own ordering page. */
export const ORDER_PLATFORMS = ['doordash', 'ubereats', 'toast', 'online'] as const
export type OrderPlatform = (typeof ORDER_PLATFORMS)[number]
/** Display names; `online` has no brand and is translated (m.site.orderOnline) */
export const ORDER_PLATFORM_LABELS: Record<Exclude<OrderPlatform, 'online'>, string> = { doordash: 'DoorDash', ubereats: 'Uber Eats', toast: 'Toast' }

/** The main button of the site (header and hero). null = automatic (see getPrimaryAction). */
export const CTA_KINDS = ['book', 'call', 'contact', 'link'] as const
export type CtaKind = (typeof CTA_KINDS)[number]
export const ctaSchema = z
  .object({
    kind: z.enum(CTA_KINDS),
    url: url.nullable().default(null),
    /** Overrides the button's default text */
    label: z.string().trim().max(40).nullable().default(null),
  })
  .refine((c) => c.kind !== 'link' || c.url !== null, { message: 'url', path: ['url'] })
export type SiteCta = z.infer<typeof ctaSchema>

export const heroSchema = z.object({
  /** Replaces the business name as the hero's big text */
  headline: optionalText(120),
  /** Replaces the tagline under it */
  subheading: optionalText(240),
})

/** How many entries each list section holds; the editors cap their Add buttons with the same numbers. */
export const SITE_LIMITS = { highlights: 12, credentials: 20, gallery: 60, beforeAfter: 20, reviews: 30, ratings: 3, serviceArea: 50 } as const

/** Review sites an overall rating can come from, with their display names (brand names, not translated) */
export const RATING_PLATFORMS = ['google', 'yelp', 'tripadvisor'] as const
export type RatingPlatform = (typeof RATING_PLATFORMS)[number]
export const RATING_PLATFORM_LABELS: Record<RatingPlatform, string> = { google: 'Google', yelp: 'Yelp', tripadvisor: 'TripAdvisor' }

export const highlightSchema = z.object({ title: z.string().min(1).max(80), text: z.string().max(400) })
export const credentialSchema = z.object({
  type: z.enum(['license', 'certification', 'membership', 'award', 'other']),
  label: z.string().min(1).max(120),
  detail: z.string().max(200).nullable().default(null),
  image: z.string().max(500).nullable().default(null),
})
export const reviewSchema = z.object({
  author: z.string().min(1).max(80),
  rating: z.number().min(1).max(5),
  text: z.string().max(2000),
  source: z.enum(['Google', 'Yelp', 'TripAdvisor', 'Other']).default('Google'),
  date: z.string().max(40).default(''),
  url: url.nullable().default(null),
})
export const galleryPhotoSchema = z.object({ path: z.string().min(1).max(500), caption: z.string().max(200).nullable().default(null) })
export const beforeAfterSchema = z.object({ before: z.string().max(500), after: z.string().max(500), caption: z.string().max(200).nullable().default(null) })
export const ratingSchema = z.object({
  platform: z.enum(RATING_PLATFORMS),
  rating: z.number().min(0).max(5),
  reviewCount: z.number().int().min(0),
  url: url.nullable().default(null),
})

export const siteSchema = z.object({
  tagline: optionalText(160),
  description: optionalText(600),
  story: optionalText(5000),
  foundedYear: z.number().int().min(1800).max(2100).nullable().default(null),
  priceRange: z.enum(['$', '$$', '$$$', '$$$$']).nullable().default(null),
  highlights: z.array(highlightSchema).max(SITE_LIMITS.highlights).default([]),
  credentials: z.array(credentialSchema).max(SITE_LIMITS.credentials).default([]),
  gallery: z.array(galleryPhotoSchema).max(SITE_LIMITS.gallery).default([]),
  /** Also show catalog photos in the gallery */
  galleryShowsCatalogPhotos: z.boolean().default(true),
  beforeAfter: z.array(beforeAfterSchema).max(SITE_LIMITS.beforeAfter).default([]),
  reviews: z.array(reviewSchema).max(SITE_LIMITS.reviews).default([]),
  ratings: z.array(ratingSchema).max(SITE_LIMITS.ratings).default([]),
  serviceArea: z.array(z.string().min(1).max(80)).max(SITE_LIMITS.serviceArea).default([]),
  social: z.partialRecord(z.enum(SOCIAL_PLATFORMS), url).default({}),
  hero: heroSchema.default({ headline: null, subheading: null }),
  cta: ctaSchema.nullable().default(null),
  orderLinks: z.partialRecord(z.enum(ORDER_PLATFORMS), url).default({}),
  announcement: z
    .object({ text: z.string().min(1).max(200), tone: z.enum(['info', 'warning', 'promo']).default('info') })
    .nullable()
    .default(null),
  seo: z
    .object({ title: optionalText(70), description: optionalText(160), ogImage: z.string().max(500).nullable().default(null) })
    .default({ title: null, description: null, ogImage: null }),
  mapEmbedUrl: url.nullable().default(null),
})
export type SiteContent = z.infer<typeof siteSchema>

/**
 * The map on the contact page is an iframe, so only Google Maps embed URLs are allowed in it (an
 * owner can't frame another site there). Used when saving and again when rendering legacy values.
 */
export function isGoogleMapsEmbed(value: string): boolean {
  try {
    const u = new URL(value)
    return u.protocol === 'https:' && ((u.hostname === 'www.google.com' && u.pathname.startsWith('/maps/embed')) || (u.hostname === 'maps.google.com' && u.searchParams.get('output') === 'embed'))
  } catch {
    return false
  }
}

export function parseSite(value: unknown): SiteContent {
  const parsed = siteSchema.safeParse(value ?? {})
  if (parsed.success) return parsed.data
  // Drop only the invalid keys, so one bad field doesn't blank the whole site
  const cleaned: Record<string, unknown> = { ...(value as object) }
  for (const issue of parsed.error.issues) delete cleaned[String(issue.path[0])]
  return siteSchema.parse(cleaned)
}

export const contactSchema = z.object({
  email: z.string().email().max(200).nullable().default(null),
  phone: z.string().max(40).nullable().default(null),
})
export type Contact = z.infer<typeof contactSchema>

export const addressSchema = z.object({
  line1: z.string().max(200).nullable().default(null),
  line2: z.string().max(200).nullable().default(null),
  city: z.string().max(100).nullable().default(null),
  state: z.string().max(100).nullable().default(null),
  postalCode: z.string().max(20).nullable().default(null),
  country: z.string().max(2).default('US'),
})
export type Address = z.infer<typeof addressSchema>

export function formatAddress(a: Address): string {
  return [a.line1, a.line2, [a.city, a.state].filter(Boolean).join(', '), a.postalCode].filter(Boolean).join(', ')
}
