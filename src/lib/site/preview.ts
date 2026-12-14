/**
 * The dashboard's live preview of a tenant site: unsaved edits laid over the saved business, and
 * which site page a clicked link opens. Pure, unit-tested (preview.test.ts).
 */
import type { Business } from '@/lib/businesses/model'
import type { SiteContent } from './schema'

/** The fields a Website tab is editing and hasn't saved yet. */
export type SiteDraft = Partial<Pick<Business, 'name' | 'industry' | 'contact' | 'address' | 'brand'>> & { site?: Partial<SiteContent> }

export function applySiteDraft(business: Business, draft: SiteDraft | null): Business {
  if (!draft) return business
  const { site, ...rest } = draft
  return { ...business, ...rest, site: { ...business.site, ...site } }
}

export type PreviewPage =
  | { page: 'home' }
  | { page: 'catalog' }
  | { page: 'item'; slug: string }
  | { page: 'about' }
  | { page: 'gallery' }
  | { page: 'contact' }
  | { page: 'book'; item: string | null }
  | { page: 'notFound' }

/**
 * The site page at a visible path such as `/services/gel-manicure` or `/book/x`. /services and
 * /menu both open the catalog: the real site redirects the one the business doesn't use.
 */
export function previewPage(href: string): PreviewPage {
  const url = new URL(href, 'http://preview.invalid')
  const parts = url.pathname.split('/').filter(Boolean).map(decodeURIComponent)
  const [first, second, ...more] = parts
  if (more.length) return { page: 'notFound' }
  if (!first) return { page: 'home' }
  if (first === 'services' || first === 'menu') return second ? { page: 'item', slug: second } : { page: 'catalog' }
  if (first === 'book') return { page: 'book', item: second ?? url.searchParams.get('item') }
  if (second) return { page: 'notFound' }
  switch (first) {
    case 'about':
    case 'gallery':
    case 'contact':
      return { page: first }
    default:
      return { page: 'notFound' }
  }
}

/**
 * What a click on a link inside the preview does: `page` opens another site page in the preview,
 * `scroll` follows an in-page anchor, `web` opens in a new tab, and `none` (phone, email) is
 * ignored, so the preview never starts a call.
 */
export function previewLinkAction(href: string): 'page' | 'scroll' | 'web' | 'none' {
  if (href.startsWith('#')) return 'scroll'
  if (href.startsWith('/') && !href.startsWith('//')) return 'page'
  if (/^https?:\/\//i.test(href)) return 'web'
  return 'none'
}

/** Messages between the Website tabs and the preview frame (same origin only). */
export type PreviewMessage<Data> =
  | { type: 'site-preview:ready' }
  | { type: 'site-preview:data'; data: Data }
  | { type: 'site-preview:open'; path: string }
