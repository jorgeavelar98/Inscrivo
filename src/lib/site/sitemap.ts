/**
 * A tenant site's robots.txt and sitemap.xml, built from the same rules as its nav (pages without
 * content are left out) plus every publicly listed catalog item. Hidden (unlisted), inactive and
 * archived items stay out. Pure, so the route handlers only fetch and serialize.
 */
import type { CatalogItem } from '@/lib/catalog/schema'
import { catalogPath, isPubliclyListed, type CatalogPageKind } from '@/lib/catalog/present'

export interface SitemapEntry {
  url: string
  lastModified?: string
  priority?: number
}

export interface SitemapInput {
  /** The site's origin, e.g. https://acme.com (no trailing slash needed) */
  origin: string
  /** Paths the nav links to ('/', '/services', '/about', ...) */
  pages: string[]
  catalog: CatalogPageKind | null
  items: Pick<CatalogItem, 'slug' | 'isActive' | 'isVisible' | 'archivedAt'>[]
  /** When the business last changed, ISO */
  lastModified?: string
}

export function sitemapEntries({ origin, pages, catalog, items, lastModified }: SitemapInput): SitemapEntry[] {
  const base = origin.replace(/\/+$/, '')
  const at = (path: string) => (path === '/' ? `${base}/` : `${base}${path}`)
  const pageEntries = [...new Set(pages)].map((path) => ({ url: at(path), lastModified, priority: path === '/' ? 1 : 0.8 }))
  const itemEntries = catalog
    ? items.filter((item) => isPubliclyListed(item as CatalogItem)).map((item) => ({ url: at(catalogPath(catalog, item.slug)), lastModified, priority: 0.6 }))
    : []
  return [...pageEntries, ...itemEntries]
}

const escapeXml = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&apos;')

export function sitemapXml(entries: SitemapEntry[]): string {
  const urls = entries.map((e) =>
    [
      '  <url>',
      `    <loc>${escapeXml(e.url)}</loc>`,
      e.lastModified ? `    <lastmod>${escapeXml(e.lastModified)}</lastmod>` : null,
      e.priority !== undefined ? `    <priority>${e.priority.toFixed(1)}</priority>` : null,
      '  </url>',
    ]
      .filter(Boolean)
      .join('\n'),
  )
  return ['<?xml version="1.0" encoding="UTF-8"?>', '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">', ...urls, '</urlset>', ''].join('\n')
}

/** Everything is crawlable except the API; `indexable: false` (e.g. a demo) blocks the whole site. */
export function robotsTxt(origin: string, { indexable = true }: { indexable?: boolean } = {}): string {
  const base = origin.replace(/\/+$/, '')
  return indexable
    ? ['User-Agent: *', 'Allow: /', 'Disallow: /api/', '', `Sitemap: ${base}/sitemap.xml`, ''].join('\n')
    : ['User-Agent: *', 'Disallow: /', ''].join('\n')
}
