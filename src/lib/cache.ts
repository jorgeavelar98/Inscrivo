import 'server-only'
import { revalidateTag, unstable_cache } from 'next/cache'

/**
 * Cache tags for public tenant data. Tenant pages are cached (unstable_cache) and dashboard
 * writes expire them immediately so owners see their changes on their site right away.
 *
 *   tenant-key:<slug|hostname>  the business lookup behind one address
 *   biz:<businessId>            everything public about one business (catalog, staff, hours)
 */
export const tags = {
  tenantKey: (key: string) => `tenant-key:${key}`,
  business: (businessId: string) => `biz:${businessId}`,
  /** The operator's platform-wide switches (src/lib/platform/settings.ts) */
  platform: 'platform-settings',
  /** The fixed plans' prices read from Stripe for the marketing site (src/lib/billing/catalog.ts) */
  pricing: 'pricing',
}

/** Expire a business's public data and the lookups behind each of its addresses. */
export function expireBusiness(businessId: string, addresses: string[] = []): void {
  revalidateTag(tags.business(businessId), { expire: 0 })
  for (const key of addresses) revalidateTag(tags.tenantKey(key), { expire: 0 })
}

/**
 * The deployment that wrote a cache entry. Vercel's data cache outlives deployments, so without
 * this a new deployment would read data parsed by older code (a field it expects may be missing).
 * Each deployment starts with its own entries; tags still expire every deployment's entries.
 */
const DEPLOYMENT = process.env.VERCEL_DEPLOYMENT_ID ?? process.env.VERCEL_GIT_COMMIT_SHA ?? 'local'

/** unstable_cache for public tenant data, keyed per deployment. Use it for every cached read. */
export function cachedRead<T extends Parameters<typeof unstable_cache>[0]>(
  fn: T,
  keyParts: string[],
  options: { tags: string[]; revalidate?: number | false },
): T {
  return unstable_cache(fn, [DEPLOYMENT, ...keyParts], options)
}
