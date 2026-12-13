import 'server-only'
import { revalidateTag } from 'next/cache'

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
}

/** Expire a business's public data and the lookups behind each of its addresses. */
export function expireBusiness(businessId: string, addresses: string[] = []): void {
  revalidateTag(tags.business(businessId), { expire: 0 })
  for (const key of addresses) revalidateTag(tags.tenantKey(key), { expire: 0 })
}
