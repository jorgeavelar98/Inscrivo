import 'server-only'
import { cache } from 'react'
import { notFound, permanentRedirect } from 'next/navigation'
import { getMessages, getLocale } from '@/lib/i18n/server'
import { tenantUrl } from '@/lib/brand'
import { resolveTenant } from './resolve'

/**
 * Everything a tenant page needs: the business (404 for unknown hosts, 301 for renamed slugs) and
 * the visitor's platform UI strings. Deduplicated per request across layout, page and metadata.
 */
export const getTenantPage = cache(async (key: string) => {
  const lookup = await resolveTenant(key)
  if (!lookup.found) {
    if (lookup.redirectToSlug) permanentRedirect(tenantUrl(lookup.redirectToSlug))
    notFound()
  }
  const [m, locale] = await Promise.all([getMessages(), getLocale()])
  return { business: lookup.business, primaryDomain: lookup.primaryDomain, m, locale }
})
