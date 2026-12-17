import 'server-only'
import { check } from '@/lib/actions'
import { brandFromPreset, THEME_PRESETS } from '@/lib/branding/schema'
import { bookingSettingsSchema } from '@/lib/booking/settings'
import { slugify } from '@/lib/hosts'
import type { Address, SiteContent } from '@/lib/site/schema'
import type { Db } from '@/lib/supabase/types'
import type { Vertical } from './model'
import { ensureSubdomainRow, settleSubdomain } from '@/lib/domains/subdomains'
import { followUp } from '@/lib/follow-up'
import { VERTICAL_TEMPLATES, templatePolicies } from './templates'

export interface SeedBusinessInput {
  slug: string
  name: string
  vertical: Vertical
  industry?: string | null
  timezone: string
  locale: 'en' | 'es'
  presetId: string
  contactEmail: string | null
  contactPhone: string | null
  address?: Address | null
  /** Already-validated site content (reviews, ratings, links): written with the business, so a bad one is caught before anything exists */
  site?: SiteContent
  /** Replaces the vertical template's default weekly hours (operator onboarding has the business's real hours) */
  hours?: { weekday: number; start: string; end: string }[]
  /** Who created it: the owner themselves (wizard), or an operator (onboarding) */
  createdBy: string | null
  /**
   * Set to give the business an owner at creation. Null starts it with no member (operator
   * onboarding invites one afterward): its provider is then a staff row named after the business,
   * and `accept_member_invite` links it to the owner when they accept.
   */
  owner: { userId: string; name: string } | null
  firstService: { name: string; priceCents: number | null; durationMin: number | null } | null
}

/**
 * The business-creation body shared by the owner's onboarding wizard (createBusiness,
 * src/lib/businesses/actions.ts) and operator onboarding (src/lib/ops/onboard.ts): the business
 * row, the vertical template's starter hours, categories, policies and first item, its owner's
 * membership when one is given, and always one staff row (the provider), so a business can take
 * appointments from its first service on, whoever ends up owning it.
 * Uses the service role, since the caller may have no membership yet for RLS to check. Rolls the
 * business back if any later insert fails.
 */
export async function seedBusiness(admin: Db, input: SeedBusinessInput): Promise<{ id: string; slug: string }> {
  const template = VERTICAL_TEMPLATES[input.vertical]
  const preset = THEME_PRESETS.find((p) => p.id === input.presetId) ?? THEME_PRESETS[0]
  const settings = bookingSettingsSchema.parse({
    ...template.settings,
    policies: templatePolicies(input.vertical),
    notifyOwnerEmail: input.contactEmail,
  })

  const business = check(
    await admin
      .from('businesses')
      .insert({
        slug: input.slug,
        name: input.name,
        vertical: input.vertical,
        industry: input.industry ?? null,
        timezone: input.timezone,
        locale: input.locale,
        contact: { email: input.contactEmail, phone: input.contactPhone },
        ...(input.address ? { address: input.address } : {}),
        ...(input.site ? { site: input.site } : {}),
        brand: brandFromPreset(preset),
        booking_settings: settings,
        created_by: input.createdBy,
      })
      .select('id, slug')
      .single(),
    'create business',
  )

  let subdomainRow: string | null
  try {
    const member = input.owner
      ? check(
          await admin.from('business_members').insert({ business_id: business.id, user_id: input.owner.userId, role: 'owner' }).select('id').single(),
          'owner membership',
        )
      : null
    // Every business has a provider. Without an owner yet it has no login to link: accepting the
    // owner's invite does that (accept_member_invite).
    const staffId = check(
      await admin.from('staff').insert({ business_id: business.id, member_id: member?.id ?? null, name: input.owner?.name ?? input.name }).select('id').single(),
      'provider staff',
    ).id
    const hours = input.hours ?? template.hours
    check(
      await admin.from('schedules').insert(hours.map((h) => ({ business_id: business.id, weekday: h.weekday, start_time: h.start, end_time: h.end }))).select('weekday'),
      'hours',
    )
    if (template.pickupWindows.length) {
      check(
        await admin.from('pickup_windows').insert(template.pickupWindows.map((w) => ({ business_id: business.id, weekday: w.weekday, start_time: w.start, end_time: w.end, capacity: w.capacity }))).select('id'),
        'pickup windows',
      )
    }
    const categories = check(
      await admin.from('catalog_categories').insert(template.categories[input.locale].map((name, sort) => ({ business_id: business.id, name, sort }))).select('id'),
      'categories',
    )
    if (input.firstService) {
      const priceCents = input.firstService.priceCents
      const item = check(
        await admin
          .from('catalog_items')
          .insert({
            business_id: business.id,
            category_id: categories[0]?.id ?? null,
            slug: slugify(input.firstService.name) || 'service',
            name: input.firstService.name,
            kind: template.firstItem.kind,
            booking_mode: template.firstItem.bookingMode,
            price_cents: priceCents,
            price_type: priceCents === null ? 'quote' : priceCents === 0 ? 'free' : 'fixed',
            duration_min: template.firstItem.bookingMode === 'appointment' ? (input.firstService.durationMin ?? template.firstItem.durationMin) : null,
            featured: true,
          })
          .select('id')
          .single(),
        'first item',
      )
      if (template.firstItem.bookingMode === 'appointment') {
        check(await admin.from('staff_services').insert({ staff_id: staffId, item_id: item.id, business_id: business.id }).select('staff_id'), 'staff service')
      }
    }
    // The address's row is part of the business: if it can't be written, none of it is kept
    subdomainRow = (await ensureSubdomainRow(admin, business.id, business.slug))?.id ?? null
  } catch (error) {
    // Don't leave a half-created business behind (cascades remove its children)
    await admin.from('businesses').delete().eq('id', business.id)
    throw error
  }

  // Its own address on Vercel: the row is written above; making Vercel match it is a follow-up,
  // since the business exists now and a failure here must not report otherwise (the tick finishes
  // it). Both creation paths, the owner's wizard and operator onboarding, get it here.
  if (subdomainRow) {
    const row = subdomainRow
    await followUp('vercel.subdomain', () => settleSubdomain(admin, row, business.slug), 'busy' as const)
  }
  return business
}
