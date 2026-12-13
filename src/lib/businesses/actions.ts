'use server'

import { z } from 'zod'
import { createAdminClient } from '@/lib/supabase/admin'
import { getUser } from '@/lib/auth/session'
import { ActionError, check, parseInput, runAction } from '@/lib/actions'
import { expireBusiness } from '@/lib/cache'
import { slugProblem, slugify } from '@/lib/hosts'
import { THEME_PRESETS, brandFromPreset } from '@/lib/branding/schema'
import { bookingSettingsSchema } from '@/lib/booking/settings'
import { SUPPORTED_TIMEZONES } from '@/lib/time'
import { VERTICALS } from './model'
import { VERTICAL_TEMPLATES, templatePolicies } from './templates'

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
 * hours, categories, policies and first item. Uses the service role because no membership exists
 * yet for RLS to check; the caller must be signed in.
 */
export async function createBusiness(input: unknown) {
  return runAction(async () => {
    const user = await getUser()
    if (!user) throw new ActionError('unauthenticated')
    const data = parseInput(createBusinessSchema, input)
    if ((await checkSlugAvailability(data.slug)) !== 'available') {
      throw new ActionError('slug_taken', undefined, { slug: ['taken'] })
    }

    const template = VERTICAL_TEMPLATES[data.vertical]
    const preset = THEME_PRESETS.find((p) => p.id === data.presetId) ?? THEME_PRESETS[0]
    const settings = bookingSettingsSchema.parse({
      ...template.settings,
      policies: templatePolicies(data.vertical),
      notifyOwnerEmail: user.email ?? null,
    })
    const supabase = createAdminClient()

    const business = check(
      await supabase
        .from('businesses')
        .insert({
          slug: data.slug,
          name: data.name,
          vertical: data.vertical,
          timezone: data.timezone,
          locale: data.locale,
          contact: { email: user.email ?? null, phone: null },
          brand: brandFromPreset(preset),
          booking_settings: settings,
          created_by: user.id,
        })
        .select('id, slug')
        .single(),
      'create business',
    )

    try {
      const member = check(
        await supabase.from('business_members').insert({ business_id: business.id, user_id: user.id, role: 'owner' }).select('id').single(),
        'owner membership',
      )
      const ownerName = (user.user_metadata?.full_name as string | undefined) ?? (user.user_metadata?.name as string | undefined) ?? data.name
      const staff = check(
        await supabase.from('staff').insert({ business_id: business.id, member_id: member.id, name: ownerName }).select('id').single(),
        'owner staff',
      )
      check(
        await supabase.from('schedules').insert(
          template.hours.map((h) => ({ business_id: business.id, weekday: h.weekday, start_time: h.start, end_time: h.end })),
        ),
        'hours',
      )
      if (template.pickupWindows.length) {
        check(
          await supabase.from('pickup_windows').insert(
            template.pickupWindows.map((w) => ({ business_id: business.id, weekday: w.weekday, start_time: w.start, end_time: w.end, capacity: w.capacity })),
          ),
          'pickup windows',
        )
      }
      const categories = check(
        await supabase
          .from('catalog_categories')
          .insert(template.categories[data.locale].map((name, sort) => ({ business_id: business.id, name, sort })))
          .select('id'),
        'categories',
      )
      if (data.firstService) {
        const priceCents = data.firstService.priceCents
        const item = check(
          await supabase
            .from('catalog_items')
            .insert({
              business_id: business.id,
              category_id: categories[0]?.id ?? null,
              slug: slugify(data.firstService.name) || 'service',
              name: data.firstService.name,
              kind: template.firstItem.kind,
              booking_mode: template.firstItem.bookingMode,
              price_cents: priceCents,
              price_type: priceCents === null ? 'quote' : priceCents === 0 ? 'free' : 'fixed',
              duration_min: template.firstItem.bookingMode === 'appointment' ? (data.firstService.durationMin ?? template.firstItem.durationMin) : null,
              featured: true,
            })
            .select('id')
            .single(),
          'first item',
        )
        if (template.firstItem.bookingMode === 'appointment') {
          check(await supabase.from('staff_services').insert({ staff_id: staff.id, item_id: item.id, business_id: business.id }), 'staff service')
        }
      }
    } catch (error) {
      // Don't leave a half-created business behind (cascades remove its children)
      await supabase.from('businesses').delete().eq('id', business.id)
      throw error
    }

    // A visit to this address before signup may have cached a 404
    expireBusiness(business.id, [business.slug])
    return { slug: business.slug }
  })
}
