'use server'

import { z } from 'zod'
import { createClient } from '@/lib/supabase/server'
import { requireBusinessAccess } from '@/lib/auth/access'
import { ActionError, parseInput, runAction } from '@/lib/actions'
import { expireBusiness } from '@/lib/cache'
import { createAdminClient } from '@/lib/supabase/admin'
import type { TablesUpdate } from '@/lib/db/types'
import { brandSchema } from '@/lib/branding/schema'
import { addressSchema, contactSchema, siteSchema } from './schema'

/** Every address a business answers on, for cache expiry. */
async function businessAddresses(businessId: string, slug: string): Promise<string[]> {
  const { data } = await createAdminClient().from('domains').select('hostname').eq('business_id', businessId)
  return [slug, ...(data ?? []).map((d) => d.hostname)]
}

/**
 * Writes through the member's own session, so RLS (is_business_editor) is enforced on top of the
 * permission check, then expires the tenant site's cached data.
 */
async function updateBusiness(businessId: string, slug: string, values: TablesUpdate<'businesses'>) {
  const supabase = await createClient()
  const { error, count } = await supabase.from('businesses').update(values, { count: 'exact' }).eq('id', businessId)
  if (error) throw new Error(`update business: ${error.message}`)
  if (!count) throw new ActionError('forbidden')
  expireBusiness(businessId, await businessAddresses(businessId, slug))
}

const saveBrandSchema = z.object({ businessId: z.string().uuid(), brand: brandSchema })

export async function saveBrand(input: unknown) {
  return runAction(async () => {
    const { businessId, brand } = parseInput(saveBrandSchema, input)
    const { business } = await requireBusinessAccess(businessId, 'website:write')
    // Images must live under this business's folder
    for (const path of [brand.logo, brand.heroImage]) {
      if (path && !path.startsWith(`${businessId}/`)) throw new ActionError('invalid')
    }
    await updateBusiness(businessId, business.slug, { brand })
    return null
  })
}

const saveContentSchema = z.object({
  businessId: z.string().uuid(),
  name: z.string().trim().min(1).max(120),
  contact: contactSchema,
  address: addressSchema,
  site: siteSchema.pick({ tagline: true, description: true, story: true, foundedYear: true, social: true, announcement: true, seo: true }),
})

export async function saveSiteContent(input: unknown) {
  return runAction(async () => {
    const data = parseInput(saveContentSchema, input)
    const { business } = await requireBusinessAccess(data.businessId, 'website:write')
    // Merge into the stored site JSON so sections edited elsewhere are kept
    const site = { ...business.site, ...data.site }
    await updateBusiness(data.businessId, business.slug, { name: data.name, contact: data.contact, address: data.address, site })
    return null
  })
}
