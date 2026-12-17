'use server'

import { z } from 'zod'
import { requireBusinessAccess } from '@/lib/auth/access'
import { ActionError, parseInput, runAction } from '@/lib/actions'
import { updateBusiness } from '@/lib/businesses/update'
import { brandSchema, type Brand } from '@/lib/branding/schema'
import { actorOf, recordActivity } from '@/lib/activity'
import { addressSchema, contactSchema, isGoogleMapsEmbed, siteSchema, type SiteContent } from './schema'
import { removeOrphanedMedia } from '@/lib/media/cleanup'
import { foreignImages, mergeSections, sectionImagePaths, siteSectionsSchema } from './sections'

const saveBrandSchema = z.object({ businessId: z.string().uuid(), brand: brandSchema })

export async function saveBrand(input: unknown) {
  return runAction(async () => {
    const { businessId, brand } = parseInput(saveBrandSchema, input)
    const ctx = await requireBusinessAccess(businessId, { feature: 'website' })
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
    const ctx = await requireBusinessAccess(data.businessId, { feature: 'website' })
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
    const ctx = await requireBusinessAccess(businessId, { feature: 'website' })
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
