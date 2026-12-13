'use server'

import { z } from 'zod'
import { requireBusinessAccess, type BusinessContext } from '@/lib/auth/access'
import { ActionError, parseInput, runAction } from '@/lib/actions'
import { expireBusiness } from '@/lib/cache'
import { createAdminClient } from '@/lib/supabase/admin'
import type { TablesUpdate } from '@/lib/db/types'
import { brandSchema, type Brand } from '@/lib/branding/schema'
import { MEDIA_BUCKET } from '@/lib/media'
import { actorOf, recordActivity } from '@/lib/activity'
import { addressSchema, contactSchema, isGoogleMapsEmbed, siteSchema, type SiteContent } from './schema'
import { foreignImages, mergeSections, orphanedImages, sectionImagePaths, siteImagePaths, siteSectionsSchema } from './sections'

/** Every address a business answers on, for cache expiry. */
async function businessAddresses(businessId: string, slug: string): Promise<string[]> {
  const { data } = await createAdminClient().from('domains').select('hostname').eq('business_id', businessId)
  return [slug, ...(data ?? []).map((d) => d.hostname)]
}

/**
 * Writes through `ctx.db` (the member's own session, so RLS's is_business_editor applies on top of
 * the permission check; the service role for an operator), then expires the tenant site's cache.
 */
async function updateBusiness(ctx: BusinessContext, values: TablesUpdate<'businesses'>) {
  const { id, slug } = ctx.business
  const { error, count } = await ctx.db.from('businesses').update(values, { count: 'exact' }).eq('id', id)
  if (error) throw new Error(`update business: ${error.message}`)
  if (!count) throw new ActionError('forbidden')
  expireBusiness(id, await businessAddresses(id, slug))
}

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
async function removeOrphanedMedia(ctx: BusinessContext, before: (string | null)[], site: SiteContent, brand: Brand) {
  try {
    const orphans = orphanedImages(ctx.business.id, before.filter((p): p is string => !!p), await mediaInUse(ctx, site, brand))
    if (!orphans.length) return
    const { error } = await ctx.db.storage.from(MEDIA_BUCKET).remove(orphans)
    if (error) console.error('[media] cleanup', error.message)
  } catch (error) {
    console.error('[media] cleanup', error)
  }
}

const saveBrandSchema = z.object({ businessId: z.string().uuid(), brand: brandSchema })

export async function saveBrand(input: unknown) {
  return runAction(async () => {
    const { businessId, brand } = parseInput(saveBrandSchema, input)
    const ctx = await requireBusinessAccess(businessId, 'website:write')
    // Images must live under this business's folder
    for (const path of [brand.logo, brand.heroImage]) {
      if (path && !path.startsWith(`${businessId}/`)) throw new ActionError('invalid')
    }
    await updateBusiness(ctx, { brand })
    const old = ctx.business.brand
    // A replaced logo is kept: emails already sent link to it in their header
    await removeOrphanedMedia(ctx, [old.heroImage], ctx.business.site, brand)
    await recordActivity(businessId, actorOf(ctx), 'website.brand', {
      fields: (Object.keys(brand) as (keyof Brand)[]).filter((k) => JSON.stringify(brand[k]) !== JSON.stringify(old[k])),
    })
    return null
  })
}

const saveContentSchema = z.object({
  businessId: z.string().uuid(),
  name: z.string().trim().min(1).max(120),
  contact: contactSchema,
  address: addressSchema,
  industry: z
    .string()
    .trim()
    .max(80)
    .nullish()
    .transform((v) => v || null),
  site: siteSchema
    .pick({ tagline: true, description: true, story: true, foundedYear: true, priceRange: true, social: true, announcement: true, seo: true, mapEmbedUrl: true })
    .refine((site) => site.mapEmbedUrl === null || isGoogleMapsEmbed(site.mapEmbedUrl), { message: 'mapEmbed', path: ['mapEmbedUrl'] }),
})

export async function saveSiteContent(input: unknown) {
  return runAction(async () => {
    const data = parseInput(saveContentSchema, input)
    const ctx = await requireBusinessAccess(data.businessId, 'website:write')
    const stored = ctx.business.site
    // The share image must be this business's own upload (or the one already saved)
    const ogImage = data.site.seo.ogImage
    if (ogImage && ogImage !== stored.seo.ogImage && !ogImage.startsWith(`${data.businessId}/`)) throw new ActionError('invalid', 'Images must be uploaded to this business')
    // Merge into the stored site JSON so sections edited elsewhere are kept
    const site = { ...stored, ...data.site }
    await updateBusiness(ctx, { name: data.name, industry: data.industry, contact: data.contact, address: data.address, site })
    await removeOrphanedMedia(ctx, [stored.seo.ogImage], site, ctx.business.brand)
    await recordActivity(data.businessId, actorOf(ctx), 'website.content', {})
    return null
  })
}

const saveSectionsSchema = z.object({ businessId: z.string().uuid(), values: siteSectionsSchema })

/**
 * Saves some of the site's trust sections (reviews, ratings, gallery, before/after, highlights,
 * credentials) from their Website tabs, keeping everything else in the site JSON. New images must
 * live in the business's own folder; images the save drops are deleted from Storage.
 */
export async function saveSiteSections(input: unknown) {
  return runAction(async () => {
    const { businessId, values } = parseInput(saveSectionsSchema, input)
    const ctx = await requireBusinessAccess(businessId, 'website:write')
    const stored = ctx.business.site
    if (foreignImages(businessId, values, stored).length) throw new ActionError('invalid', 'Images must be uploaded to this business')
    const site = mergeSections(stored, values)
    await updateBusiness(ctx, { site })
    const keys = Object.keys(values)
    await removeOrphanedMedia(ctx, sectionImagePaths(Object.fromEntries(keys.map((k) => [k, stored[k as keyof SiteContent]]))), site, ctx.business.brand)
    await recordActivity(businessId, actorOf(ctx), 'website.sections', { sections: keys })
    return null
  })
}
