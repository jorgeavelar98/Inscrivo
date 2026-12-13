/**
 * Which pages a tenant site shows and what its main call to action is. Pages without content stay
 * out of the nav. Phase 3 switches the CTA to /book.
 */
import type { Business } from '@/lib/businesses/model'
import type { Messages } from '@/lib/i18n/messages'
import type { CatalogPageKind } from '@/lib/catalog/present'
import { completePairs } from './sections'

export interface SiteNavLink {
  href: string
  label: string
}

export function hasAboutPage(b: Business): boolean {
  return Boolean(b.site.story || b.site.description || b.site.highlights.length || b.site.credentials.length)
}

/**
 * `catalogPhotos`: how many catalog photos the gallery may borrow (when the owner allows it).
 * Before/after pairs count only when complete, because /gallery shows only those.
 */
export function hasGalleryPage(b: Pick<Business, 'site'>, catalogPhotos = 0): boolean {
  return b.site.gallery.length > 0 || completePairs(b.site.beforeAfter).length > 0 || (b.site.galleryShowsCatalogPhotos && catalogPhotos > 0)
}

export interface SiteNavOptions {
  /** The public catalog page, or null when nothing is listed */
  catalog: CatalogPageKind | null
  catalogPhotos?: number
}

export function getSiteNav(b: Business, m: Messages, { catalog, catalogPhotos = 0 }: SiteNavOptions): SiteNavLink[] {
  return [
    { href: '/', label: m.site.home },
    ...(catalog ? [{ href: `/${catalog}`, label: catalog === 'menu' ? m.site.menu : m.site.services }] : []),
    ...(hasAboutPage(b) ? [{ href: '/about', label: m.site.about }] : []),
    ...(hasGalleryPage(b, catalogPhotos) ? [{ href: '/gallery', label: m.site.gallery }] : []),
    { href: '/contact', label: m.site.contact },
  ]
}

export interface SiteAction {
  href: string
  label: string
  external?: boolean
}

export function getPrimaryAction(b: Business, m: Messages): SiteAction {
  if (b.contact.phone) return { href: `tel:${b.contact.phone.replace(/[^\d+]/g, '')}`, label: m.site.callUs, external: true }
  return { href: '/contact', label: m.site.contact }
}
