'use server'

import { z } from 'zod'
import { createAdminClient } from '@/lib/supabase/admin'
import { getUser } from '@/lib/auth/session'
import { ActionError, parseInput, runAction } from '@/lib/actions'
import { expireBusiness } from '@/lib/cache'
import { slugProblem } from '@/lib/hosts'
import { SUPPORTED_TIMEZONES } from '@/lib/time'
import { VERTICALS } from './model'
import { seedBusiness } from './seed'

export type SlugStatus = 'available' | 'taken' | 'reserved' | 'invalid'

export async function checkSlugAvailability(slug: string): Promise<SlugStatus> {
  const problem = slugProblem(slug)
  if (problem) return problem
  const supabase = createAdminClient()
  const [{ count: live }, { count: old }] = await Promise.all([
    supabase.from('businesses').select('id', { count: 'exact', head: true }).eq('slug', slug),
    supabase.from('business_slug_history').select('old_slug', { count: 'exact', head: true }).eq('old_slug', slug),
  ])
  return (live ?? 0) + (old ?? 0) > 0 ? 'taken' : 'available'
}

const createBusinessSchema = z.object({
  name: z.string().trim().min(1).max(120),
  slug: z.string().trim().toLowerCase(),
  vertical: z.enum(VERTICALS),
  timezone: z.enum(SUPPORTED_TIMEZONES.map((t) => t.value) as [string, ...string[]]),
  presetId: z.string(),
  locale: z.enum(['en', 'es']),
  firstService: z
    .object({
      name: z.string().trim().min(1).max(200),
      priceCents: z.number().int().min(0).nullable(),
      durationMin: z.number().int().min(5).max(1440).nullable(),
    })
    .nullable(),
})

/**
 * Creates a business from the onboarding wizard: the business row, the caller's owner membership,
 * a staff row for them (every business has at least one provider), and the vertical's starter
 * hours, categories, policies and first item (seedBusiness, shared with operator onboarding). The
 * caller must be signed in; uses the service role because no membership exists yet for RLS to check.
 */
export async function createBusiness(input: unknown) {
  return runAction(async () => {
    const user = await getUser()
    if (!user) throw new ActionError('unauthenticated')
    const data = parseInput(createBusinessSchema, input)
    if ((await checkSlugAvailability(data.slug)) !== 'available') {
      throw new ActionError('slug_taken', undefined, { slug: ['taken'] })
    }
    const ownerName = (user.user_metadata?.full_name as string | undefined) ?? (user.user_metadata?.name as string | undefined) ?? data.name
    const business = await seedBusiness(createAdminClient(), {
      slug: data.slug,
      name: data.name,
      vertical: data.vertical,
      timezone: data.timezone,
      locale: data.locale,
      presetId: data.presetId,
      contactEmail: user.email ?? null,
      contactPhone: null,
      createdBy: user.id,
      owner: { userId: user.id, name: ownerName },
      firstService: data.firstService,
    })
    // A visit to this address before signup may have cached a 404
    expireBusiness(business.id, [business.slug])
    return { slug: business.slug }
  })
}
