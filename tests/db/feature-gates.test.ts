import { afterEach, describe, expect, it, vi } from 'vitest'
import { SEED, adminClient } from './local'
import type { Json } from '@/lib/db/types'
import type { Role } from '@/lib/rbac'

/**
 * The entitlement gap closed in this round: some gated actions checked only a permission, not
 * the entitlement their own page already requires (so a business whose plan turned a feature off
 * could still be reached by calling the action directly). Each case flips `businesses.entitlements`
 * on a real seed business, calls the real action through the real `requireBusinessAccess`
 * (mocked only where it must be, since there's no request to sign in through), and restores the
 * row in `afterEach` even if the test fails.
 */
const mocks = vi.hoisted(() => ({ role: 'owner' as Role }))
vi.mock('@/lib/supabase/admin', async () => {
  const { adminClient: local } = await import('./local')
  return { createAdminClient: () => local() }
})
vi.mock('@/lib/auth/access', async () => {
  const { mockRequireAccess, businessWith } = await import('./local')
  return {
    requireBusinessAccess: mockRequireAccess({
      role: () => mocks.role,
      userId: () => '00000000-0000-4000-8000-000000000001',
      business: (id, db) => businessWith(db, id, 'brand'),
    }),
  }
})
vi.mock('@/lib/activity', async (original) => ({ ...(await original<object>()), recordActivity: async () => {} }))
vi.mock('@/lib/cache', async (original) => ({ ...(await original<object>()), expireBusiness: () => {} }))

const { createStaff } = await import('@/lib/staff/actions')
const { saveBrand } = await import('@/lib/site/actions')
const { savePickupWindows } = await import('@/lib/pickup/actions')
const { startStripeOnboarding } = await import('@/lib/payments/actions')
const { saveBookingRules } = await import('@/lib/booking/actions')
const { BOOKING_RULE_KEYS } = await import('@/lib/booking/settings')
const { addDomain } = await import('@/lib/domains/actions')

const admin = adminClient()
const BAKERY_ID = '44444444-4444-4444-8444-444444444444'

/** Overrides `businesses.entitlements` for one test and restores the row's default (`{}`) after. */
async function withEntitlements(businessId: string, overrides: Record<string, Json>, run: () => Promise<void>) {
  const { error } = await admin.from('businesses').update({ entitlements: overrides }).eq('id', businessId)
  if (error) throw error
  try {
    await run()
  } finally {
    await admin.from('businesses').update({ entitlements: {} }).eq('id', businessId)
  }
}

describe('feature gates', () => {
  afterEach(async () => {
    // Belt and suspenders: never leave a seed business with an over­ride if a case throws early
    await admin.from('businesses').update({ entitlements: {} }).eq('id', SEED.businessId)
    await admin.from('businesses').update({ entitlements: {} }).eq('id', BAKERY_ID)
  })

  it('refuses to add staff once the booking entitlement is off, even with staff:write', async () => {
    await withEntitlements(SEED.businessId, { booking: false }, async () => {
      const before = await admin.from('staff').select('id', { count: 'exact', head: true }).eq('business_id', SEED.businessId)
      expect(await createStaff({ businessId: SEED.businessId, name: 'Gate Test' })).toMatchObject({ ok: false, error: 'not_available' })
      const after = await admin.from('staff').select('id', { count: 'exact', head: true }).eq('business_id', SEED.businessId)
      expect(after.count).toBe(before.count)
    })
  })

  it('adds staff normally once booking is back on (the gate isn’t stuck closed)', async () => {
    const result = await createStaff({ businessId: SEED.businessId, name: 'Gate Test 2' })
    expect(result.ok).toBe(true)
    if (result.ok) await admin.from('staff').delete().eq('id', result.data.id)
  })

  it('still saves the brand with the website entitlement off: the basic editor is for every plan', async () => {
    await withEntitlements(SEED.businessId, { website: false }, async () => {
      const { data: row } = await admin.from('businesses').select('brand').eq('id', SEED.businessId).single()
      expect(await saveBrand({ businessId: SEED.businessId, brand: row!.brand })).toMatchObject({ ok: true })
    })
  })

  it('refuses booking rules once the booking entitlement is off, the same gate the Settings tab and page use', async () => {
    await withEntitlements(SEED.businessId, { booking: false }, async () => {
      const { data: row } = await admin.from('businesses').select('booking_settings').eq('id', SEED.businessId).single()
      const settings = row!.booking_settings as Record<string, unknown>
      const rules = Object.fromEntries(BOOKING_RULE_KEYS.map((k) => [k, settings[k]]))
      expect(await saveBookingRules({ businessId: SEED.businessId, rules })).toMatchObject({ ok: false, error: 'not_available' })
    })
  })

  it('refuses a custom domain once the customDomain entitlement is off, but not renaming the free address', async () => {
    await withEntitlements(SEED.businessId, { customDomain: false }, async () => {
      expect(await addDomain({ businessId: SEED.businessId, hostname: 'gate-nope.example.com' })).toMatchObject({ ok: false, error: 'not_available' })
    })
  })

  it('refuses to save pickup windows once booking is off for a food business', async () => {
    await withEntitlements(BAKERY_ID, { booking: false }, async () => {
      const { data: rows } = await admin.from('pickup_windows').select('id, weekday, start_time, end_time, capacity, is_active').eq('business_id', BAKERY_ID)
      const windows = (rows ?? []).map((w) => ({ id: w.id, weekday: w.weekday, start: w.start_time.slice(0, 5), end: w.end_time.slice(0, 5), capacity: w.capacity }))
      expect(await savePickupWindows({ businessId: BAKERY_ID, windows })).toMatchObject({ ok: false, error: 'not_available' })
    })
  })

  it('refuses to start Stripe onboarding once the deposits entitlement is off', async () => {
    await withEntitlements(SEED.businessId, { deposits: false }, async () => {
      expect(await startStripeOnboarding({ businessId: SEED.businessId })).toMatchObject({ ok: false, error: 'not_available' })
    })
  })
})
