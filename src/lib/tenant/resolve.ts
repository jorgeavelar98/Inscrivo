import 'server-only'
import { cache } from 'react'
import { createAdminClient } from '@/lib/supabase/admin'
import { BUSINESS_COLUMNS, toBusiness, type Business, type BusinessRow } from '@/lib/businesses/model'
import { parseTenantKey } from '@/lib/routing'
import { tenantUrl } from '@/lib/brand'
import { cachedRead, tags } from '@/lib/cache'
import { siteVisible } from '@/lib/billing/lock'
import { getPlatformSettings } from '@/lib/platform/settings'

export type TenantLookup =
  | { found: true; business: Business; primaryDomain: string | null }
  | { found: false; redirectToSlug?: string }

type AddressLookup = { businessId: string | null; redirectToSlug?: string }

/**
 * Normalizes a route key to the address the cache is tagged with: the slug, or the hostname
 * without `www.` (the form stored in `domains` and passed to `expireBusiness`).
 */
function addressOf(key: string): { slug: string } | { hostname: string } {
  const target = parseTenantKey(key)
  return 'slug' in target ? target : { hostname: target.hostname.replace(/^www\./, '') }
}

/** Which business an address belongs to. Tagged by address: renames and domain changes expire it. */
async function lookupAddress(address: { slug: string } | { hostname: string }): Promise<AddressLookup> {
  const supabase = createAdminClient()
  if ('hostname' in address) {
    const { data } = await supabase
      .from('domains')
      .select('business_id')
      .eq('hostname', address.hostname)
      .eq('kind', 'custom')
      .not('verified_at', 'is', null)
      .is('removed_at', null)
      .maybeSingle()
    return { businessId: data?.business_id ?? null }
  }
  const { data } = await supabase.from('businesses').select('id').eq('slug', address.slug).maybeSingle()
  if (data) return { businessId: data.id }
  // A renamed business keeps its old address working
  const { data: old } = await supabase
    .from('business_slug_history')
    .select('businesses(slug)')
    .eq('old_slug', address.slug)
    .maybeSingle()
  const current = (old?.businesses as { slug: string } | null)?.slug
  return current ? { businessId: null, redirectToSlug: current } : { businessId: null }
}

/** The business itself. Tagged by business id, so every `expireBusiness(id)` refreshes it. */
async function loadBusiness(businessId: string): Promise<TenantLookup> {
  const supabase = createAdminClient()
  const [{ data: row }, { data: domain }] = await Promise.all([
    supabase.from('businesses').select(BUSINESS_COLUMNS).eq('id', businessId).maybeSingle<BusinessRow>(),
    supabase
      .from('domains')
      .select('hostname')
      .eq('business_id', businessId)
      .eq('is_primary', true)
      .not('verified_at', 'is', null)
      .is('removed_at', null)
      .maybeSingle(),
  ])
  if (!row || row.status === 'suspended') return { found: false }
  return { found: true, business: toBusiness(row), primaryDomain: domain?.hostname ?? null }
}

/**
 * The business behind a tenant route key (slug or custom hostname). Cached across requests in two
 * steps (address -> id, id -> business) and deduplicated within a request, so layouts, pages and
 * metadata can all call it.
 */
export const resolveTenant = cache(async (key: string): Promise<TenantLookup> => {
  const address = addressOf(key)
  const tag = 'slug' in address ? address.slug : address.hostname
  const found = await cachedRead(() => lookupAddress(address), ['tenant-address', tag], {
    tags: [tags.tenantKey(tag)],
    revalidate: 3600,
  })()
  if (!found.businessId) return { found: false, redirectToSlug: found.redirectToSlug }
  const businessId = found.businessId
  const lookup = await cachedRead(() => loadBusiness(businessId), ['tenant-business', businessId], {
    tags: [tags.business(businessId)],
    revalidate: 3600,
  })()
  if (!lookup.found) return lookup
  // A locked business keeps its site unless the lock takes it down (the business's own setting,
  // else the platform's). Decided here, outside the business's cache, so the platform switch
  // reaches every site within its own few minutes; locking a business flushes its cache at once.
  const { billing, status } = lookup.business
  if (billing.lockedAt && !siteVisible({ status, lockedAt: billing.lockedAt, lockTakesSiteDown: billing.lockTakesSiteDown }, (await getPlatformSettings()).lockTakesSiteDown)) {
    return { found: false }
  }
  return lookup
})

/**
 * A business's public address for links from the dashboard: its verified primary custom domain if
 * it has one, else its subdomain. Reads the cached tenant lookup, so a domain change shows up as
 * soon as expireBusiness() runs.
 */
export async function getSiteUrl(slug: string, path = '/'): Promise<string> {
  const lookup = await resolveTenant(slug)
  return tenantUrl(slug, path, lookup.found ? lookup.primaryDomain : null)
}
