import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { SEED, adminClient, anonClient, userClient } from './local'

/**
 * An operator's switches for one business (src/lib/businesses/operator-settings.ts and
 * public.operator_update_business): each plan feature on, off or back to the plan, suspended or
 * active, the billing numbers; each change and its log entry (operators only) in one transaction;
 * what the change calls for done at once (open card pages checked, the business's caches); and
 * behavior changed with no deploy: no booking flow, no owner actions, no site while suspended.
 * Nobody but an operator can make or read any of it.
 */
const mocks = vi.hoisted(() => ({
  access: { status: 'operator', email: 'overrides-test@example.com' } as { status: string; email?: string },
  closed: [] as string[],
  expired: [] as string[],
}))
vi.mock('@/lib/supabase/admin', async () => {
  const { adminClient: local } = await import('./local')
  return { createAdminClient: () => local() }
})
vi.mock('@/lib/cache', async (original) => ({
  ...(await original<object>()),
  expireBusiness: (id: string) => void mocks.expired.push(id),
  cachedRead: <T,>(fn: T) => fn,
}))
vi.mock('next/cache', async (original) => ({ ...(await original<object>()), revalidateTag: () => {} }))
vi.mock('@/lib/payments/checkout', async (original) => ({
  ...(await original<object>()),
  closeUnpayableSessions: async (business: { id: string }) => void mocks.closed.push(business.id),
}))
vi.mock('@/lib/operator-auth', () => ({
  getOperatorAccess: async () => mocks.access,
  operatorApiError: async () => (mocks.access.status === 'operator' ? null : Response.json({ error: 'Forbidden' }, { status: 403 })),
}))

const { updateBusinessOverrides, loadBusinessSettingsPanel } = await import('@/lib/businesses/operator-settings')
const { PATCH } = await import('@/app/api/operator/business/route')
const { loadBusiness } = await import('@/lib/businesses/load')
const { loadBookingFlow } = await import('@/lib/booking/public')
const { featureAllowed } = await import('@/lib/features')
const { resolveTenant } = await import('@/lib/tenant/resolve')

const admin = adminClient()
const OPS = 'overrides-test@example.com'
const created: string[] = []

async function makeBusiness(plan = 'standard') {
  const id = crypto.randomUUID()
  const slug = `ovr-${id.slice(0, 8)}`
  const { error } = await admin.from('businesses').insert({ id, slug, name: 'Overrides', vertical: 'beauty', timezone: 'America/Los_Angeles', plan, status: 'active' })
  if (error) throw new Error(error.message)
  created.push(id)
  return { id, slug }
}
const stored = async (id: string) => (await admin.from('businesses').select('entitlements, status').eq('id', id).single()).data!
const entries = async (id: string) => (await admin.from('platform_activity').select('actor_email, action, details').eq('business_id', id).order('created_at')).data ?? []
const patch = (body: unknown) => PATCH(new Request('http://localhost/api/operator/business', { method: 'PATCH', body: JSON.stringify(body) }) as never)

beforeEach(() => {
  mocks.access = { status: 'operator', email: OPS }
  mocks.closed.length = 0
  mocks.expired.length = 0
})
afterAll(async () => {
  if (created.length) await admin.from('businesses').delete().in('id', created)
  await admin.from('platform_activity').delete().eq('actor_email', OPS)
})

describe('features', () => {
  it('turns a feature off for one business, on against its plan, and back to the plan; each change logged from and to', async () => {
    const b = await makeBusiness('basic')
    expect(await updateBusinessOverrides(b.slug, { entitlements: { booking: true, removeBadge: true } }, OPS)).toMatchObject({ ok: true })
    expect((await loadBusiness(b.id))!.grants).toMatchObject({ booking: true, removeBadge: true, deposits: false })
    expect(await updateBusinessOverrides(b.slug, { entitlements: { booking: null, staffCount: 3 } }, OPS)).toMatchObject({ ok: true })
    expect((await stored(b.id)).entitlements).toEqual({ removeBadge: true, staffCount: 3 })
    expect((await loadBusiness(b.id))!.grants).toMatchObject({ booking: false, staffCount: 3 })
    expect((await entries(b.id)).map((e) => e.details)).toEqual([
      { 'entitlements.booking': { from: null, to: true }, 'entitlements.removeBadge': { from: null, to: true } },
      { 'entitlements.booking': { from: true, to: null }, 'entitlements.staffCount': { from: null, to: 3 } },
    ])
    expect((await entries(b.id))[0]).toMatchObject({ actor_email: OPS, action: 'business.settings' })
    // The business's caches go, and its open card pages are checked against the new rule
    expect(mocks.expired).toContain(b.id)
    expect(mocks.closed).toContain(b.id)
  })

  it('a business with booking off has no booking flow, and its owner can’t act on its bookings, with no deploy', async () => {
    const b = await makeBusiness('standard')
    const before = (await loadBusiness(b.id))!
    expect(featureAllowed('manageBookings', { role: 'owner', entitlements: before.grants })).toBe(true)
    await updateBusinessOverrides(b.slug, { entitlements: { booking: false } }, OPS)
    const after = (await loadBusiness(b.id))!
    expect(await loadBookingFlow(after, null)).toBeNull()
    expect(featureAllowed('manageBookings', { role: 'owner', entitlements: after.grants })).toBe(false)
    expect(featureAllowed('bookings', { role: 'owner', entitlements: after.grants, offers: { appointments: true, hasBookings: true, preorders: false, hasOrders: false } })).toBe(false)
  })

  it('refuses an unknown feature, a wrong value or a staff limit out of range, and writes nothing', async () => {
    const b = await makeBusiness()
    for (const body of [{ entitlements: { surprise: true } }, { entitlements: { booking: 'yes' } }, { entitlements: { staffCount: 0 } }, { entitlements: { staffCount: 501 } }, { entitlements: { staffCount: 1.5 } }, { status: 'draft' }, { depositFeeBps: 2501 }, { lockoutDays: -1 }, { plan: 'pro' }]) {
      expect(await updateBusinessOverrides(b.slug, body, OPS), JSON.stringify(body)).toMatchObject({ ok: false, status: 400 })
    }
    // The database refuses the same on its own, whoever calls it
    for (const p_patch of [{ entitlements: { surprise: true } }, { entitlements: { staffCount: 0 } }, { status: 'draft' }, { deposit_fee_bps: 9999 }, { plan: 'pro' }, { entitlements: { booking: false }, lockout_days: 'many' }]) {
      const { error } = await admin.rpc('operator_update_business', { p_business: b.id, p_patch, p_actor: OPS })
      expect(error, JSON.stringify(p_patch)).not.toBeNull()
    }
    expect(await stored(b.id)).toEqual({ entitlements: {}, status: 'active' })
    expect(await entries(b.id)).toEqual([])
  })

  it('logs nothing and touches nothing when nothing changes', async () => {
    const b = await makeBusiness()
    expect(await updateBusinessOverrides(b.slug, { entitlements: { booking: null }, status: 'active' }, OPS)).toEqual({ ok: true, changes: {} })
    expect(await entries(b.id)).toEqual([])
    expect(mocks.closed).toEqual([])
  })
})

describe('status', () => {
  it('suspending takes the site down and checks its card pages; reactivating brings it back', async () => {
    const actor = OPS
    expect((await resolveTenant('test-nails')).found).toBe(true)
    try {
      expect(await updateBusinessOverrides('test-nails', { status: 'suspended' }, actor)).toMatchObject({ ok: true, changes: { status: { from: 'active', to: 'suspended' } } })
      expect((await resolveTenant('test-nails')).found).toBe(false)
      expect(mocks.closed).toContain(SEED.businessId)
    } finally {
      await updateBusinessOverrides('test-nails', { status: 'active' }, actor)
    }
    expect((await resolveTenant('test-nails')).found).toBe(true)
  })
})

describe('the panel and the route', () => {
  it('shows the plan’s values, the overrides, what is in force and what turning things off would strand', async () => {
    const b = await makeBusiness('standard')
    await updateBusinessOverrides(b.slug, { entitlements: { deposits: false } }, OPS)
    const panel = (await loadBusinessSettingsPanel(b.slug))!
    expect(panel).toMatchObject({ plan: 'standard', status: 'active', overrides: { deposits: false }, activeBookings: 0, openCardSessions: 0, locked: false })
    expect(panel.planDefaults.deposits).toBe(true)
    expect(panel.effective.deposits).toBe(false)
    expect(panel.history.map((e) => e.action)).toEqual(['business.settings'])
    expect(await loadBusinessSettingsPanel('no-such-business')).toBeNull()
  })

  it('refuses anyone who isn’t an operator, an unknown business and a bad body; applies a change as the operator', async () => {
    const b = await makeBusiness()
    mocks.access = { status: 'forbidden', email: 'owner@example.com' }
    expect((await patch({ slug: b.slug, status: 'suspended' })).status).toBe(403)
    expect((await stored(b.id)).status).toBe('active')
    mocks.access = { status: 'operator', email: OPS }
    expect((await patch({ slug: 'no-such-business', status: 'suspended' })).status).toBe(404)
    expect((await patch({ status: 'suspended' })).status).toBe(400)
    expect((await patch({ slug: b.slug, entitlements: { booking: 'off' } })).status).toBe(400)
    expect((await patch({ slug: b.slug, entitlements: { removeBadge: true } })).status).toBe(200)
    expect((await stored(b.id)).entitlements).toEqual({ removeBadge: true })
  })
})

describe('who can reach it', () => {
  it('a business owner can’t change their own features or status, call the function, or read its log', async () => {
    const { client } = await userClient(SEED.ownerEmail)
    const before = await stored(SEED.businessId)
    for (const c of [client, anonClient()]) {
      await c.from('businesses').update({ entitlements: { removeBadge: true } }).eq('id', SEED.businessId)
      await c.from('businesses').update({ status: 'suspended' }).eq('id', SEED.businessId)
      const call = await c.rpc('operator_update_business', { p_business: SEED.businessId, p_patch: { status: 'suspended' }, p_actor: 'me' })
      expect(call.error).not.toBeNull()
      expect((await c.from('platform_activity').select('id').eq('business_id', SEED.businessId)).data ?? []).toEqual([])
    }
    expect(await stored(SEED.businessId)).toEqual(before)
    // The owner still edits what is theirs (the column grant is only on what the operator decides)
    expect((await client.from('businesses').update({ name: 'Test Nails' }).eq('id', SEED.businessId)).error).toBeNull()
  })
})
