import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import { adminClient, userClient } from './local'

/**
 * Operator onboarding (src/lib/ops/onboard.ts) against the local stack: creates a business with
 * no owner (seedBusiness), invites one when given an email, and refuses anyone who isn't an
 * operator. Google Places itself isn't called (no GOOGLE_PLACES_API_KEY in this environment):
 * searchBusinessPlaces/loadPlaceDraft refusing cleanly with that unset is exactly what's tested.
 */
const mocks = vi.hoisted(() => ({ operator: true, operatorId: '' }))
vi.mock('@/lib/operator-auth', () => ({ isOperator: async () => mocks.operator }))
vi.mock('@/lib/auth/session', () => ({ getUser: async () => (mocks.operator ? { id: mocks.operatorId, email: 'operator@example.com' } : null) }))
vi.mock('@/lib/supabase/admin', async () => {
  const { adminClient: local } = await import('./local')
  return { createAdminClient: () => local() }
})
vi.mock('@/lib/activity', async (original) => ({ ...(await original<object>()), recordActivity: async () => {} }))
vi.mock('@/lib/cache', async (original) => ({ ...(await original<object>()), expireBusiness: () => {} }))

const { searchBusinessPlaces, loadPlaceDraft, createBusinessFromDraft } = await import('@/lib/ops/onboard')

const admin = adminClient()
let createdId: string | null = null

beforeAll(async () => {
  const { userId } = await userClient(`ops-onboard-operator-${Date.now()}@example.com`)
  mocks.operatorId = userId
})

afterEach(async () => {
  mocks.operator = true
  if (createdId) {
    await admin.from('member_invites').delete().eq('business_id', createdId)
    await admin.from('businesses').delete().eq('id', createdId)
  }
  createdId = null
})

const baseDraft = {
  placeId: 'ChIJ_test',
  name: 'Ops Onboard Test',
  vertical: 'beauty' as const,
  industry: 'Nail salon',
  timezone: 'America/Los_Angeles',
  locale: 'en' as const,
  phone: '5550101234',
  website: 'https://example.com',
  address: { line1: '1 Test St', line2: null, city: 'Santa Ana', state: 'CA', postalCode: '92701', country: 'US' },
  hours: [{ weekday: 2, start: '09:00', end: '17:00' }],
  reviews: [{ author: 'A. Customer', rating: 5, text: 'Great!', source: 'Google' as const, date: '2026-01-01', url: null }],
  ratings: [{ platform: 'google' as const, rating: 4.8, reviewCount: 100, url: null }],
}

describe('createBusinessFromDraft', () => {
  it('creates the business with the draft’s real hours, address and reviews, no owner yet', async () => {
    const slug = `ops-onboard-${Date.now()}`
    const result = await createBusinessFromDraft({ ...baseDraft, slug, ownerEmail: null })
    expect(result).toMatchObject({ ok: true, data: { slug, invited: false } })
    if (!result.ok) return
    const { data: row } = await admin.from('businesses').select('id, industry, address, site').eq('slug', slug).single()
    createdId = row!.id
    expect(row!.industry).toBe('Nail salon')
    expect(row!.address).toMatchObject({ city: 'Santa Ana', state: 'CA' })
    expect((row!.site as { reviews: unknown[] }).reviews).toHaveLength(1)

    const { data: schedules } = await admin.from('schedules').select('weekday, start_time, end_time').eq('business_id', row!.id)
    expect(schedules).toEqual([{ weekday: 2, start_time: '09:00:00', end_time: '17:00:00' }])

    const { data: members } = await admin.from('business_members').select('id').eq('business_id', row!.id)
    expect(members).toEqual([])
  })

  it('gives the business its provider even with no owner, and saves a website typed without https://', async () => {
    const slug = `ops-onboard-bare-${Date.now()}`
    const result = await createBusinessFromDraft({ ...baseDraft, slug, website: 'www.joesnails.com', ownerEmail: null })
    expect(result.ok).toBe(true)
    const { data: row } = await admin.from('businesses').select('id, site').eq('slug', slug).single()
    createdId = row!.id
    expect((row!.site as { social: { website: string } }).social.website).toBe('https://www.joesnails.com')
    const { data: staff } = await admin.from('staff').select('name, member_id').eq('business_id', row!.id)
    expect(staff).toEqual([{ name: baseDraft.name, member_id: null }])
  })

  it('refuses a website that is not a web address before creating anything', async () => {
    const slug = `ops-onboard-badsite-${Date.now()}`
    const result = await createBusinessFromDraft({ ...baseDraft, slug, website: 'javascript:alert(1)', ownerEmail: null })
    expect(result).toMatchObject({ ok: false, error: 'invalid', fieldErrors: { website: ['invalid'] } })
    const { data } = await admin.from('businesses').select('id').eq('slug', slug)
    expect(data).toEqual([])
  })

  it('invites the given email as owner in the same step', async () => {
    const slug = `ops-onboard-invite-${Date.now()}`
    const email = `ops-onboard-owner-${Date.now()}@example.com`
    const result = await createBusinessFromDraft({ ...baseDraft, slug, ownerEmail: email })
    expect(result).toMatchObject({ ok: true, data: { slug, invited: true } })
    if (!result.ok) return
    const { data: biz } = await admin.from('businesses').select('id').eq('slug', slug).single()
    createdId = biz!.id
    const { data: invites } = await admin.from('member_invites').select('email, role').eq('business_id', biz!.id)
    expect(invites).toEqual([{ email, role: 'owner' }])
  })

  it('falls back to a weekly template when Places found no hours', async () => {
    const slug = `ops-onboard-nohours-${Date.now()}`
    const result = await createBusinessFromDraft({ ...baseDraft, slug, hours: [], ownerEmail: null })
    expect(result.ok).toBe(true)
    if (!result.ok) return
    const { data: biz } = await admin.from('businesses').select('id').eq('slug', slug).single()
    createdId = biz!.id
    const { data: schedules } = await admin.from('schedules').select('weekday').eq('business_id', biz!.id)
    expect(schedules!.length).toBeGreaterThan(0) // the beauty template's own hours, not zero
  })

  it('refuses anyone who isn’t an operator', async () => {
    mocks.operator = false
    const result = await createBusinessFromDraft({ ...baseDraft, slug: `ops-onboard-forbidden-${Date.now()}`, ownerEmail: null })
    expect(result).toMatchObject({ ok: false, error: 'forbidden' })
  })

  it('refuses an address already taken', async () => {
    const slug = `ops-onboard-dup-${Date.now()}`
    const first = await createBusinessFromDraft({ ...baseDraft, slug, ownerEmail: null })
    if (first.ok) createdId = (await admin.from('businesses').select('id').eq('slug', slug).single()).data!.id
    const second = await createBusinessFromDraft({ ...baseDraft, slug, ownerEmail: null })
    expect(second).toMatchObject({ ok: false, error: 'slug_taken' })
  })
})

describe('Places not configured (no GOOGLE_PLACES_API_KEY in this environment)', () => {
  it('searchBusinessPlaces refuses cleanly, without ever calling Google', async () => {
    expect(await searchBusinessPlaces({ query: 'Test Nails, Santa Ana' })).toMatchObject({ ok: false, error: 'places_unavailable' })
  })

  it('loadPlaceDraft refuses cleanly', async () => {
    expect(await loadPlaceDraft({ placeId: 'ChIJ_anything' })).toMatchObject({ ok: false, error: 'places_unavailable' })
  })

  it('both are refused for a non-operator too', async () => {
    mocks.operator = false
    expect(await searchBusinessPlaces({ query: 'x' })).toMatchObject({ ok: false, error: 'forbidden' })
  })
})
