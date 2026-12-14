import 'server-only'
import type { BusinessContext } from '@/lib/auth/access'
import type { Brand } from '@/lib/branding/schema'
import type { SiteContent } from '@/lib/site/schema'
import { orphanedImages, siteImagePaths } from '@/lib/site/sections'
import { MEDIA_BUCKET } from './index'

/** Every image the business still references: site, brand, catalog and staff photos. */
async function mediaInUse(ctx: BusinessContext, site: SiteContent, brand: Brand): Promise<string[]> {
  const [items, staff] = await Promise.all([
    ctx.db.from('catalog_items').select('photos').eq('business_id', ctx.business.id),
    ctx.db.from('staff').select('photo').eq('business_id', ctx.business.id),
  ])
  if (items.error || staff.error) throw new Error(`media in use: ${(items.error ?? staff.error)?.message}`)
  const catalog = items.data.flatMap((row) => (Array.isArray(row.photos) ? row.photos : []).map((p) => (p as { path?: unknown })?.path))
  return [...siteImagePaths(site), brand.logo, brand.heroImage, ...catalog, ...staff.data.map((row) => row.photo)].filter(
    (p): p is string => typeof p === 'string' && p.length > 0,
  )
}

/**
 * Best effort, after a save: deletes the files in `before` that nothing references any more, so
 * replaced and removed images don't pile up in Storage. A failure only logs; the save stands.
 */
export async function removeOrphanedMedia(ctx: BusinessContext, before: (string | null)[], site: SiteContent, brand: Brand) {
  try {
    const orphans = orphanedImages(ctx.business.id, before.filter((p): p is string => !!p), await mediaInUse(ctx, site, brand))
    if (!orphans.length) return
    const { error } = await ctx.db.storage.from(MEDIA_BUCKET).remove(orphans)
    if (error) console.error('[media] cleanup', error.message)
  } catch (error) {
    console.error('[media] cleanup', error)
  }
}
