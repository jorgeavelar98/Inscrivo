/**
 * The site sections edited on their own Website tabs and saved through `saveSiteSections`: the
 * trust content (reviews, ratings, gallery, before/after, highlights, credentials) and the Home
 * tab's hero text, main button and ordering links. Pure: the
 * merge, image-ownership and cleanup rules are unit-tested (sections.test.ts).
 */
import { z } from 'zod'
import { siteSchema, type SiteContent } from './schema'
import { isOwnMediaPath } from '@/lib/media/paths'

export const SITE_SECTION_KEYS = ['reviews', 'ratings', 'gallery', 'galleryShowsCatalogPhotos', 'beforeAfter', 'highlights', 'credentials', 'hero', 'cta', 'orderLinks'] as const
export type SiteSectionKey = (typeof SITE_SECTION_KEYS)[number]
export type SiteSections = Partial<Pick<SiteContent, SiteSectionKey>>

/**
 * Any subset of the sections; keys left out are kept as stored. Built from the inner types
 * (`unwrap()` drops the defaults), because a defaulted field would fill in an empty list for every
 * key the form didn't send and wipe the other tabs' sections.
 */
const { shape } = siteSchema
export const siteSectionsSchema = z
  .object({
    reviews: shape.reviews.unwrap().optional(),
    // One rating per platform: the site shows a badge per platform
    ratings: shape.ratings
      .unwrap()
      .refine((ratings) => new Set(ratings.map((r) => r.platform)).size === ratings.length, { message: 'duplicate' })
      .optional(),
    gallery: shape.gallery.unwrap().optional(),
    galleryShowsCatalogPhotos: shape.galleryShowsCatalogPhotos.unwrap().optional(),
    beforeAfter: shape.beforeAfter.unwrap().optional(),
    highlights: shape.highlights.unwrap().optional(),
    credentials: shape.credentials.unwrap().optional(),
    hero: shape.hero.unwrap().optional(),
    cta: shape.cta.unwrap().optional(),
    orderLinks: shape.orderLinks.unwrap().optional(),
  })
  .strict()

const nonEmpty = (paths: (string | null | undefined)[]): string[] => paths.filter((p): p is string => !!p)

/** Image paths referenced by the given sections. */
export function sectionImagePaths(site: SiteSections): string[] {
  return nonEmpty([
    ...(site.gallery ?? []).map((p) => p.path),
    ...(site.beforeAfter ?? []).flatMap((p) => [p.before, p.after]),
    ...(site.credentials ?? []).map((c) => c.image),
  ])
}

/** Every image path the site JSON references. */
export function siteImagePaths(site: SiteContent): string[] {
  return [...sectionImagePaths(site), ...nonEmpty([site.seo.ogImage])]
}

export function mergeSections(site: SiteContent, patch: SiteSections): SiteContent {
  return { ...site, ...patch }
}

/**
 * Paths in `patch` that the business may not reference: anything outside its own folder that
 * wasn't already stored (migrated data is kept as is, but nothing new can borrow another
 * business's files or point at an outside URL).
 */
export function foreignImages(businessId: string, patch: SiteSections, stored: SiteContent): string[] {
  const existing = new Set(siteImagePaths(stored))
  return sectionImagePaths(patch).filter((p) => !isOwnMediaPath(businessId, p) && !existing.has(p))
}

/**
 * Files to delete after a save: referenced before, no longer referenced anywhere (`stillUsed`
 * holds every path the business still uses: site, brand, catalog), and inside its own folder.
 */
export function orphanedImages(businessId: string, before: string[], stillUsed: Iterable<string>): string[] {
  const used = new Set(stillUsed)
  return Array.from(new Set(before)).filter((p) => !used.has(p) && isOwnMediaPath(businessId, p) && !/^https?:\/\//.test(p))
}

/** Before/after pairs that have both photos (the only ones the site shows). */
export function completePairs(pairs: SiteContent['beforeAfter']): SiteContent['beforeAfter'] {
  return pairs.filter((p) => p.before.trim() && p.after.trim())
}
