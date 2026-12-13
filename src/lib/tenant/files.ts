import 'server-only'
import { tenantUrl } from '@/lib/brand'
import type { Business } from '@/lib/businesses/model'
import { resolveTenant } from './resolve'

/**
 * For a tenant's plain-text files (robots.txt, sitemap.xml): the business and its canonical origin
 * (custom domain when verified), or the response to send instead: 404 for unknown addresses, 301
 * to the same file on the new address for renamed slugs.
 */
export async function tenantForFile(key: string, file: string): Promise<{ business: Business; origin: string } | Response> {
  const lookup = await resolveTenant(key)
  if (!lookup.found) {
    if (lookup.redirectToSlug) return Response.redirect(tenantUrl(lookup.redirectToSlug, `/${file}`), 301)
    return new Response('Not found', { status: 404 })
  }
  const origin = new URL(tenantUrl(lookup.business.slug, '/', lookup.primaryDomain)).origin
  return { business: lookup.business, origin }
}

/** Served through the CDN for an hour; owners' changes show up in search engines' next crawl anyway. */
export const FILE_CACHE_CONTROL = 'public, max-age=0, s-maxage=3600, stale-while-revalidate=86400'
