import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import type Stripe from 'stripe'
import { SEED, adminClient, mockRequireAccess, userIdByEmail } from './local'

/**
 * Settings → Plan's Subscribe against the local database with Stripe stubbed: one open Checkout
 * page per business, on the current terms (src/lib/billing/stripe.ts `checkoutTerms`). A second
 * Subscribe reuses the open page instead of closing it and replaying an answer whose page was
 * closed; a page on other terms (a new price, tax switched on) is closed and a new one made.
 * The same flow against real Stripe test mode is billing-stripe.test.ts (opt-in).
 */
type Session = { id: string; url: string; status: 'open' | 'expired'; metadata: Record<string, string>; customer: string }
const state = vi.hoisted(() => ({ sessions: [] as Session[], keys: [] as string[], stripeTax: false }))

const stripeStub = {
  customers: {
    search: vi.fn(async () => ({ data: [] })),
    create: vi.fn(async () => ({ id: `cus_chk_${crypto.randomUUID().slice(0, 8)}` })),
  },
  products: {
    list: vi.fn(() => ({ async *[Symbol.asyncIterator]() { yield { id: 'prod_custom', name: 'Website Hosting — Custom' } } })),
  },
  checkout: {
    sessions: {
      list: vi.fn(({ customer }: { customer: string }) => ({
        async *[Symbol.asyncIterator]() {
          for (const s of state.sessions.filter((x) => x.customer === customer && x.status === 'open')) yield s
        },
      })),
      expire: vi.fn(async (id: string) => {
        const s = state.sessions.find((x) => x.id === id)!
        s.status = 'expired'
        return s
      }),
      create: vi.fn(async (params: { customer: string; metadata: Record<string, string> }, opts: { idempotencyKey: string }) => {
        state.keys.push(opts.idempotencyKey)
        const id = `cs_${state.sessions.length + 1}`
        const s: Session = { id, url: `https://checkout.stripe.com/c/pay/${id}`, status: 'open', metadata: params.metadata, customer: params.customer }
        state.sessions.push(s)
        return s
      }),
    },
  },
}

vi.mock('@/lib/supabase/admin', async () => {
  const { adminClient: local } = await import('./local')
  return { createAdminClient: () => local() }
})
vi.mock('@/lib/cache', async (original) => ({ ...(await original<object>()), expireBusiness: () => {}, cachedRead: <T,>(fn: T) => fn }))
vi.mock('@/lib/payments/stripe', async (original) => ({
  ...(await original<object>()),
  getStripe: () => ({ stripe: stripeStub as unknown as Stripe, config: { livemode: false, secretKey: 'sk_test_unused', connectWebhookSecret: null, accountEventsSecret: null, billingWebhookSecret: null } }),
}))
vi.mock('@/lib/platform/settings', async (original) => {
  const actual = await original<typeof import('@/lib/platform/settings')>()
  return { ...actual, getPlatformSettingsNow: async () => ({ ...(await actual.getPlatformSettingsNow()), billingLivemode: false, stripeTax: state.stripeTax }) }
})
vi.mock('@/lib/auth/access', async () => {
  const { loadBusiness } = await import('@/lib/businesses/load')
  return { requireBusinessAccess: mockRequireAccess({ role: () => 'owner', userId: () => ownerId, business: async (id) => (await loadBusiness(id))! }) }
})

const { startSubscriptionCheckout } = await import('@/lib/billing/actions')
const admin = adminClient()
const businesses: string[] = []
let ownerId = ''

async function offered(monthlyCents = 4900): Promise<string> {
  const id = crypto.randomUUID()
  const { error } = await admin.from('businesses').insert({ id, slug: `bchk-${id.slice(0, 8)}`, name: 'Checkout Terms', vertical: 'services', timezone: 'America/Los_Angeles' })
  if (error) throw new Error(error.message)
  businesses.push(id)
  await admin.from('billing_offers').insert({ business_id: id, plan: 'custom', monthly_cents: monthlyCents })
  await admin.from('business_billing').update({ billing_state: 'offered' }).eq('business_id', id)
  return id
}

async function subscribe(businessId: string): Promise<string> {
  const r = await startSubscriptionCheckout({ businessId })
  if (!r.ok) throw new Error(`refused: ${r.error}`)
  return r.data.url
}

beforeAll(async () => {
  ownerId = (await userIdByEmail(SEED.ownerEmail))!
})
beforeEach(() => {
  state.sessions = []
  state.keys = []
  state.stripeTax = false
  vi.clearAllMocks()
})
afterAll(async () => {
  if (businesses.length) await admin.from('businesses').delete().in('id', businesses)
})

describe('Subscribe opens one Checkout page on the current terms', () => {
  // The review's finding: a second Subscribe within a minute closed the first page, then replayed
  // its answer under the same idempotency key, sending the owner to an expired page
  it('a second Subscribe on the same terms sends the owner to the page already open, closing nothing', async () => {
    const id = await offered()
    const first = await subscribe(id)
    const second = await subscribe(id)
    expect(second).toBe(first)
    expect(stripeStub.checkout.sessions.create).toHaveBeenCalledTimes(1)
    expect(stripeStub.checkout.sessions.expire).not.toHaveBeenCalled()
    expect(state.sessions.filter((s) => s.status === 'open')).toHaveLength(1)
  })

  it('new terms (a new price, tax switched on) close the old page and open one under a key never used before', async () => {
    const id = await offered()
    const first = await subscribe(id)
    await admin.from('billing_offers').update({ monthly_cents: 5900, version: 2 }).eq('business_id', id)
    const repriced = await subscribe(id)
    state.stripeTax = true
    const taxed = await subscribe(id)
    expect(new Set([first, repriced, taxed]).size).toBe(3)
    expect(state.sessions.map((s) => s.status)).toEqual(['expired', 'expired', 'open'])
    expect(new Set(state.keys).size).toBe(3)
    expect(state.sessions[2].metadata.terms).toContain('tax=1')
  })

  it('a page closed elsewhere (it expired, the operator changed the offer) is never handed out again', async () => {
    const id = await offered()
    const first = await subscribe(id)
    state.sessions[0].status = 'expired'
    const next = await subscribe(id)
    expect(next).not.toBe(first)
    expect(state.sessions.map((s) => s.status)).toEqual(['expired', 'open'])
  })
})
