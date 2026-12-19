import { afterAll, afterEach, describe, expect, it, vi } from 'vitest'
import { adminClient } from './local'

/**
 * The marketing site's prices (src/lib/billing/catalog.ts) come from Stripe by the checkout's
 * lookup keys: a price changed in Stripe shows without a deploy, a plan Stripe lacks (or Stripe
 * itself failing) shows "ask us" rather than a wrong amount, and an operator's Refresh drops the
 * kept prices and is logged. A fake Stripe stands in; the cache is passed through.
 */
const OPS = 'pricing-test@example.com'
const mocks = vi.hoisted(() => ({
  prices: {} as Record<string, number>,
  fail: false,
  configured: true,
  expired: [] as string[],
  access: { status: 'operator', email: 'pricing-test@example.com', root: true } as { status: string; email?: string; root?: boolean },
}))
vi.mock('@/lib/supabase/admin', async () => {
  const { adminClient: local } = await import('./local')
  return { createAdminClient: () => local() }
})
vi.mock('@/lib/cache', async (original) => ({ ...(await original<object>()), cachedRead: <T,>(fn: T) => fn }))
vi.mock('next/cache', async (original) => ({ ...(await original<object>()), revalidateTag: (tag: string) => void mocks.expired.push(tag) }))
vi.mock('@/lib/operator-auth', () => ({
  getOperatorAccess: async () => mocks.access,
  operatorApiError: async () => (mocks.access.status === 'operator' ? null : Response.json({ error: 'Forbidden' }, { status: 403 })),
}))
vi.mock('@/lib/payments/stripe', async (original) => ({
  ...(await original<object>()),
  getStripe: () =>
    mocks.configured
      ? {
          config: { livemode: false },
          stripe: {
            prices: {
              list: async ({ lookup_keys }: { lookup_keys: string[] }) => {
                if (mocks.fail) throw new Error('stripe down')
                return {
                  data: lookup_keys
                    .filter((key) => key in mocks.prices)
                    .map((key) => ({ id: `price_${key}`, lookup_key: key, unit_amount: mocks.prices[key], currency: 'usd', recurring: key.includes('monthly') ? { interval: 'month' } : null })),
                }
              },
            },
          },
        }
      : null,
}))

const { PLAN_LOOKUP_KEYS } = await import('@/lib/billing/plans')
const { publicPrices } = await import('@/lib/billing/catalog')
const { POST } = await import('@/app/api/operator/pricing/route')

const admin = adminClient()
const setPrices = (cents: Record<'basic' | 'standard' | 'pro', [number, number | null]>) => {
  mocks.prices = {}
  for (const [plan, [monthly, setup]] of Object.entries(cents) as ['basic' | 'standard' | 'pro', [number, number | null]][]) {
    mocks.prices[PLAN_LOOKUP_KEYS[plan].monthly] = monthly
    if (setup !== null) mocks.prices[PLAN_LOOKUP_KEYS[plan].setup] = setup
  }
}
const refresh = () => POST(new Request('http://localhost/api/operator/pricing', { method: 'POST', body: '{}' }) as never)

afterEach(() => {
  mocks.fail = false
  mocks.configured = true
  mocks.expired = []
  mocks.access = { status: 'operator', email: OPS, root: true }
})
afterAll(async () => {
  await admin.from('platform_activity').delete().eq('actor_email', OPS)
})

describe('prices on the marketing site', () => {
  it('are what Stripe has now, by the checkout’s lookup keys; a change in Stripe shows with no deploy', async () => {
    setPrices({ basic: [6900, 39900], standard: [9900, 69900], pro: [19900, 119900] })
    expect(await publicPrices()).toEqual({
      basic: { monthlyCents: 6900, setupCents: 39900 },
      standard: { monthlyCents: 9900, setupCents: 69900 },
      pro: { monthlyCents: 19900, setupCents: 119900 },
    })
    setPrices({ basic: [7900, null], standard: [9900, 69900], pro: [19900, 119900] })
    expect((await publicPrices())?.basic).toEqual({ monthlyCents: 7900, setupCents: null })
  })

  it('are null (the page asks visitors to write) when a plan is missing, Stripe fails, or isn’t set up', async () => {
    setPrices({ basic: [6900, 39900], standard: [9900, 69900], pro: [19900, 119900] })
    delete mocks.prices[PLAN_LOOKUP_KEYS.pro.monthly]
    expect(await publicPrices()).toBeNull()
    setPrices({ basic: [6900, 39900], standard: [9900, 69900], pro: [19900, 119900] })
    mocks.fail = true
    expect(await publicPrices()).toBeNull()
    mocks.fail = false
    mocks.configured = false
    expect(await publicPrices()).toBeNull()
  })
})

describe('Refresh prices', () => {
  it('drops the kept prices, answers with Stripe’s, and is logged; only for operators', async () => {
    setPrices({ basic: [6900, 39900], standard: [9900, 69900], pro: [19900, 119900] })
    const res = await refresh()
    expect(res.status).toBe(200)
    expect(mocks.expired).toEqual(['pricing'])
    const { data } = await admin.from('platform_activity').select('business_id, action, details').eq('actor_email', OPS)
    expect(data).toEqual([{ business_id: null, action: 'pricing.refresh', details: { prices: expect.objectContaining({ pro: { monthlyCents: 19900, setupCents: 119900 } }) } }])

    mocks.fail = true
    expect((await refresh()).status).toBe(502)
    mocks.access = { status: 'forbidden', email: 'owner@example.com' }
    mocks.expired = []
    expect((await refresh()).status).toBe(403)
    expect(mocks.expired).toEqual([])
  })
})
