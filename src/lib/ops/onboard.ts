'use server'

import { z } from 'zod'
import { isOperator } from '@/lib/operator-auth'
import { getUser } from '@/lib/auth/session'
import { ActionError, parseInput, runAction } from '@/lib/actions'
import { createAdminClient } from '@/lib/supabase/admin'
import { expireBusiness } from '@/lib/cache'
import { checkSlugAvailability } from '@/lib/businesses/actions'
import { VERTICALS } from '@/lib/businesses/model'
import { seedBusiness } from '@/lib/businesses/seed'
import { DEFAULT_PRESET_BY_VERTICAL } from '@/lib/branding/schema'
import { addressSchema, ratingSchema, reviewSchema, siteSchema } from '@/lib/site/schema'
import { getPlaceDetails, searchPlaces, PlacesApiError, placesConfigured } from '@/lib/places/client'
import { placeToDraft, type BusinessDraft } from '@/lib/places/draft'
import { inviteMember } from '@/lib/team/actions'
import { offerInputSchema } from '@/lib/billing/offer'
import { runOperatorBillingAction } from '@/lib/billing/operator'
import { reportedFollowUp, SKIPPED, type StepOutcome } from '@/lib/follow-up'

/**
 * /ops → Onboard: search Google Places for a business, read its details into an editable draft
 * (src/lib/places/draft.ts does the mapping, no network), then create it — the same
 * seedBusiness() body the owner's own wizard uses (src/lib/businesses/seed.ts), with the real
 * hours, address and reviews Places gave, and no owner yet. Giving an email invites them as owner
 * in the same step (src/lib/team/actions.ts); leaving it blank creates the business for an
 * operator to invite later from Settings → Team, in support mode.
 */

async function requireOperator(): Promise<string> {
  if (!(await isOperator())) throw new ActionError('forbidden')
  const user = await getUser()
  if (!user) throw new ActionError('unauthenticated')
  return user.id
}

async function operatorEmail(): Promise<string> {
  const user = await getUser()
  if (!user?.email) throw new ActionError('unauthenticated')
  return user.email
}

export interface PlaceCandidate {
  placeId: string
  name: string
  address: string
}

const searchSchema = z.object({ query: z.string().trim().min(1).max(200) })

/** Free-text search ("name, city"), the same shape as InscrivoSites' onboarding script used. */
export async function searchBusinessPlaces(input: unknown) {
  return runAction<{ candidates: PlaceCandidate[] }>(async () => {
    await requireOperator()
    if (!placesConfigured()) throw new ActionError('places_unavailable')
    const { query } = parseInput(searchSchema, input)
    let places
    try {
      places = await searchPlaces(query)
    } catch (error) {
      throw new Error(error instanceof PlacesApiError ? error.message : 'Places search failed')
    }
    return { candidates: places.map((p) => ({ placeId: p.id, name: p.displayName?.text?.trim() || 'Unknown', address: p.formattedAddress ?? '' })) }
  })
}

const draftSchema = z.object({ placeId: z.string().trim().min(1).max(300) })

/** Reads full details for one candidate and maps them into the editable draft. */
export async function loadPlaceDraft(input: unknown) {
  return runAction<BusinessDraft>(async () => {
    await requireOperator()
    if (!placesConfigured()) throw new ActionError('places_unavailable')
    const { placeId } = parseInput(draftSchema, input)
    try {
      return placeToDraft(await getPlaceDetails(placeId))
    } catch (error) {
      throw new Error(error instanceof PlacesApiError ? error.message : 'Places lookup failed')
    }
  })
}

const createSchema = z.object({
  placeId: z.string().trim().max(300).nullable(),
  slug: z.string().trim().toLowerCase(),
  name: z.string().trim().min(1).max(120),
  vertical: z.enum(VERTICALS),
  industry: z.string().trim().max(80).nullable(),
  timezone: z.string().min(1).max(60),
  locale: z.enum(['en', 'es']),
  phone: z.string().trim().max(40).nullable(),
  website: z.string().trim().max(500).nullable(),
  address: addressSchema.nullable(),
  hours: z.array(z.object({ weekday: z.number().int().min(0).max(6), start: z.string().max(5), end: z.string().max(5) })).max(50),
  reviews: z.array(reviewSchema).max(30),
  ratings: z.array(ratingSchema).max(3),
  /** Invited as owner right away when given; left to invite later (Settings → Team) otherwise */
  ownerEmail: z.string().trim().toLowerCase().max(200).nullable(),
  /** The plan to offer the business, set in the same step (the owner subscribes from Settings → Plan); none leaves it a demo */
  offer: offerInputSchema.nullish(),
})

/** What happened to each step that follows the creation: shown to the operator, each with its way to do it by hand */
export type OnboardSteps = { invite: StepOutcome; offer: StepOutcome }

/**
 * Creates the business (seedBusiness, no owner yet), then invites the owner and sets the offer
 * when given. Those two are follow-ups (reportedFollowUp): the business exists either way, so
 * neither can fail the creation, and the result says how each went.
 */
export async function createBusinessFromDraft(input: unknown) {
  return runAction<{ slug: string; steps: OnboardSteps }>(async () => {
    const operatorId = await requireOperator()
    const data = parseInput(createSchema, input)
    if ((await checkSlugAvailability(data.slug)) !== 'available') {
      throw new ActionError('slug_taken', undefined, { slug: ['taken'] })
    }
    // Everything that can be refused is checked before anything is written
    const site = siteSchema.safeParse({ reviews: data.reviews, ratings: data.ratings, social: data.website ? { website: data.website } : undefined })
    if (!site.success) throw new ActionError('invalid', undefined, { website: ['invalid'] })
    const admin = createAdminClient()
    const business = await seedBusiness(admin, {
      slug: data.slug,
      name: data.name,
      vertical: data.vertical,
      industry: data.industry,
      timezone: data.timezone,
      locale: data.locale,
      presetId: DEFAULT_PRESET_BY_VERTICAL[data.vertical],
      contactEmail: data.ownerEmail,
      contactPhone: data.phone,
      address: data.address,
      site: site.data,
      hours: data.hours.length ? data.hours : undefined,
      createdBy: operatorId,
      owner: null,
      firstService: null,
    })

    const { ownerEmail, offer } = data
    const steps: OnboardSteps = {
      invite: ownerEmail ? await reportedFollowUp('onboard invite', () => inviteMember({ businessId: business.id, email: ownerEmail, role: 'owner' })) : SKIPPED,
      offer: offer ? await reportedFollowUp('onboard offer', async () => runOperatorBillingAction(business.slug, { action: 'set_offer', offer }, await operatorEmail())) : SKIPPED,
    }

    expireBusiness(business.id, [business.slug])
    return { slug: business.slug, steps }
  })
}
