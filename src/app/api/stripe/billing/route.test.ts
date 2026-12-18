import Stripe from 'stripe'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const SECRET = 'whsec_billing_unit_test_only'
const stripe = new Stripe('sk_test_unit_only')

const mocks = vi.hoisted(() => ({
  livemode: false,
  secret: 'whsec_billing_unit_test_only' as string | null,
  process: vi.fn(async (): Promise<unknown> => ({ status: 'done', outcome: 'subscription_synced' })),
}))

vi.mock('@/lib/payments/stripe', () => ({
  getStripe: () => ({ stripe, config: { livemode: mocks.livemode, billingWebhookSecret: mocks.secret } }),
}))
vi.mock('@/lib/payments/webhook-events', () => ({ processStripeEvent: mocks.process }))

const { POST } = await import('./route')

function event(overrides: Record<string, unknown> = {}) {
  return {
    id: 'evt_billing_1',
    object: 'event',
    api_version: '2026-02-25',
    type: 'customer.subscription.updated',
    livemode: false,
    created: 1_790_000_000,
    data: { object: { id: 'sub_1', object: 'subscription' } },
    ...overrides,
  }
}

function post(payload: object, opts: { secret?: string; signature?: string | null } = {}) {
  const body = JSON.stringify(payload)
  const signature = opts.signature === undefined ? stripe.webhooks.generateTestHeaderString({ payload: body, secret: opts.secret ?? SECRET }) : opts.signature
  return POST(new Request('http://localhost/api/stripe/billing', { method: 'POST', body, headers: signature ? { 'stripe-signature': signature } : {} }))
}

beforeEach(() => {
  vi.clearAllMocks()
  mocks.livemode = false
  mocks.secret = SECRET
  mocks.process.mockResolvedValue({ status: 'done', outcome: 'subscription_synced' })
})

describe('/api/stripe/billing', () => {
  it('hands the named subscription to the event inbox, with no connected account', async () => {
    const res = await post(event())
    expect(res.status).toBe(200)
    expect(mocks.process).toHaveBeenCalledWith(expect.anything(), { id: 'evt_billing_1', type: 'customer.subscription.updated', livemode: false, account: null, ref: { kind: 'subscription', id: 'sub_1' } })
  })

  it('maps an invoice to its subscription', async () => {
    await post(event({ id: 'evt_2', type: 'invoice.payment_failed', data: { object: { id: 'in_1', parent: { type: 'subscription_details', subscription_details: { subscription: 'sub_7' } } } } }))
    expect(mocks.process).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ ref: { kind: 'subscription', id: 'sub_7' } }))
  })

  it('refuses a missing, wrong or other endpoint’s signature, and handles nothing', async () => {
    expect((await post(event(), { signature: null })).status).toBe(400)
    expect((await post(event(), { secret: 'whsec_somebody_else' })).status).toBe(400)
    expect((await post(event(), { signature: 'nonsense' })).status).toBe(400)
    expect(mocks.process).not.toHaveBeenCalled()
  })

  it('is off without a secret for this endpoint (the Connect secret is not taken for it)', async () => {
    mocks.secret = null
    expect((await post(event())).status).toBe(503)
    expect(mocks.process).not.toHaveBeenCalled()
  })

  it('ignores an event of the other Stripe mode', async () => {
    const res = await post(event({ livemode: true }))
    expect(await res.json()).toEqual({ received: true, ignored: 'mode' })
    mocks.livemode = true
    expect((await (await post(event({ livemode: false }))).json())).toEqual({ received: true, ignored: 'mode' })
    expect(mocks.process).not.toHaveBeenCalled()
  })

  it('leaves a connected account’s event to the Connect endpoint', async () => {
    const res = await post(event({ account: 'acct_1' }))
    expect(await res.json()).toEqual({ received: true, ignored: 'account' })
    expect(mocks.process).not.toHaveBeenCalled()
  })

  it('acknowledges events it has no use for, so a new Stripe event type never breaks delivery', async () => {
    const res = await post(event({ type: 'customer.created', data: { object: { id: 'cus_1' } } }))
    expect(await res.json()).toEqual({ received: true, ignored: 'type' })
    expect((await post(event({ type: 'checkout.session.completed', data: { object: { id: 'cs_1', mode: 'payment' } } }))).status).toBe(200)
    expect(mocks.process).not.toHaveBeenCalled()
  })

  it('answers a repeated delivery as a duplicate, and a failure with 500 so Stripe delivers it again', async () => {
    mocks.process.mockResolvedValueOnce({ status: 'duplicate' })
    expect(await (await post(event())).json()).toEqual({ received: true, duplicate: true })
    mocks.process.mockResolvedValueOnce({ status: 'failed', error: 'boom' })
    expect((await post(event())).status).toBe(500)
  })
})
