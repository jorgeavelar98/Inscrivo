/**
 * Which pages a tenant site shows and what its main call to action is. Pages without content stay
 * out of the nav.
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

/** Anchor attributes for an action: web links open in a new tab (tel: and site paths don't). */
export function actionLinkProps(action: SiteAction): { href: string; target?: '_blank'; rel?: string } {
  return /^https?:\/\//i.test(action.href) ? { href: action.href, target: '_blank', rel: 'noreferrer' } : { href: action.href }
}

export function telHref(phone: string): string {
  return `tel:${phone.replace(/[^\d+]/g, '')}`
}

/**
 * The site's main button (header and hero).
 * - Automatic (no `site.cta`): with the booking entitlement, "Order now" when something can be
 *   ordered for pickup (`orderable`) and the business is food or has nothing to book; else "Book
 *   now" when a publicly listed appointment item can be taken (`bookable`). Otherwise "Call us"
 *   when there is a phone, else "Contact". So menu-only and quote-only businesses keep call/contact.
 * - Chosen by the owner (`site.cta`): used when it can work, with the owner's label; a choice that
 *   can't work right now (book with nothing bookable or orderable, call without a phone) falls
 *   back to automatic. "Book online" also means ordering, for a business that takes orders.
 */
export function getPrimaryAction(
  b: Pick<Business, 'contact' | 'site' | 'entitlements' | 'vertical'>,
  m: Messages,
  { bookable, orderable = false }: { bookable: boolean; orderable?: boolean },
): SiteAction {
  const canBook = bookable && b.entitlements.booking
  const canOrder = orderable && b.entitlements.booking
  const phone = b.contact.phone
  const online: SiteAction | null =
    canOrder && (b.vertical === 'food' || !canBook) ? { href: '/order', label: m.site.orderNow }
    : canBook ? { href: '/book', label: m.site.book }
    : null
  const call: SiteAction | null = phone ? { href: telHref(phone), label: m.site.callUs, external: true } : null
  const contact: SiteAction = { href: '/contact', label: m.site.contact }

  const cta = b.site.cta
  const chosen: SiteAction | null =
    cta?.kind === 'book' ? online
    : cta?.kind === 'call' ? call
    : cta?.kind === 'contact' ? contact
    : cta?.kind === 'link' && cta.url ? { href: cta.url, label: m.site.learnMore, external: true }
    : null
  if (chosen) return cta?.label ? { ...chosen, label: cta.label } : chosen
  return online ?? call ?? contact
}
