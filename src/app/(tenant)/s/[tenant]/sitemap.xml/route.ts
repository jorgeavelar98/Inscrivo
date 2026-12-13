import type { NextRequest } from 'next/server'
import { getCatalogView } from '@/lib/catalog/data'
import { catalogNavOptions } from '@/lib/catalog/present'
import { messages } from '@/lib/i18n/messages'
import { getSiteNav } from '@/lib/site/nav'
import { sitemapEntries, sitemapXml } from '@/lib/site/sitemap'
import { FILE_CACHE_CONTROL, tenantForFile } from '@/lib/tenant/files'

/**
 * <tenant>/sitemap.xml (the proxy rewrites it here): the pages the site's nav shows plus every
 * item the services/menu page lists (so items in a hidden category stay out), from the same
 * cached reads the pages use.
 */
export async function GET(_request: NextRequest, ctx: RouteContext<'/s/[tenant]/sitemap.xml'>) {
  const tenant = await tenantForFile((await ctx.params).tenant, 'sitemap.xml')
  if (tenant instanceof Response) return tenant
  const { business, origin } = tenant
  const view = await getCatalogView(business)
  const nav = catalogNavOptions(view)
  // Only the hrefs are used; any locale's labels will do
  const pages = getSiteNav(business, messages.en, nav).map((link) => link.href)
  const xml = sitemapXml(sitemapEntries({ origin, pages, catalog: nav.catalog, items: view.sections.flatMap((s) => s.items) }))
  return new Response(xml, { headers: { 'Content-Type': 'application/xml; charset=utf-8', 'Cache-Control': FILE_CACHE_CONTROL } })
}
