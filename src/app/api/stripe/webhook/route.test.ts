import Stripe from 'stripe'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const SECRET = 'whsec_unit_test_only'
const stripe = new Stripe('sk_test_unit_only')

const mocks = vi.hoisted(() => ({
  livemode: false,
  process: vi.fn(async (): Promise<unknown> => ({ status: 'done', outcome: 'paid' })),
}))

vi.mock('@/lib/payments/stripe', () => ({
  getStripe: () => ({ stripe, config: { livemode: mocks.livemode, connectWebhookSecret: SECRET } }),
}))
vi.mock('@/lib/payments/webhook-events', () => ({ processStripeEvent: mocks.process }))

const { POST } = await import('./route')

function event(overrides: Record<string, unknown> = {}) {
  return {
    id: 'evt_test_1',
    object: 'event',
    type: 'checkout.session.completed',
    livemode: false,
    account: 'acct_test_1',
    api_version: '2026-11-18.endive',
    created: 1_797_000_000,
    data: { object: { id: 'cs_test_1', object: 'checkout.session', payment_status: 'paid' } },
    ...overrides,
  }
}

function post(payload: object, opts: { secret?: string; signature?: string | null } = {}) {
  const body = JSON.stringify(payload)
  const signature = opts.signature === undefined
    ? stripe.webhooks.generateTestHeaderString({ payload: body, secret: opts.secret ?? SECRET })
    : opts.signature
  return POST(new Request('http://localhost/api/stripe/webhook', {
    method: 'POST',
    body,
    headers: signature ? { 'stripe-signature': signature } : {},
  }))
}

beforeEach(() => {
  vi.clearAllMocks()
  mocks.livemode = false
  mocks.process.mockResolvedValue({ status: 'done', outcome: 'paid' })
})

describe('/api/stripe/webhook', () => {
  it('handles a payment event once and reports the outcome', async () => {
    const res = await post(event())
    expect(res.status).toBe(200)
    expect(await res.json()).toMatchObject({ received: true, outcome: 'paid' })
    expect(mocks.process).toHaveBeenCalledWith(expect.anything(), {
      id: 'evt_test_1', type: 'checkout.session.completed', livemode: false, account: 'acct_test_1',
      ref: { kind: 'checkout_session', id: 'cs_test_1' },
    })
  })

  it('names the refund, charge or dispute an event is about, never its copy of the object', async () => {
    await post(event({ type: 'charge.refund.updated', data: { object: { id: 're_test_1', object: 'refund', status: 'pending' } } }))
    await post(event({ id: 'evt_test_2', type: 'charge.dispute.updated', data: { object: { id: 'du_test_1', object: 'dispute', status: 'under_review' } } }))
    expect(mocks.process.mock.calls.map((c) => (c as unknown[])[1])).toEqual([
      expect.objectContaining({ ref: { kind: 'refund', id: 're_test_1' } }),
      expect.objectContaining({ ref: { kind: 'dispute', id: 'du_test_1' } }),
    ])
  })

  it('refuses a missing, forged or tampered signature', async () => {
    expect((await post(event(), { signature: null })).status).toBe(400)
    expect((await post(event(), { secret: 'whsec_other' })).status).toBe(400)
    const body = JSON.stringify(event())
    const signature = stripe.webhooks.generateTestHeaderString({ payload: body, secret: SECRET })
    const tampered = await POST(new Request('http://localhost/api/stripe/webhook', {
      method: 'POST',
      body: body.replace('"paid"', '"unpaid"'),
      headers: { 'stripe-signature': signature },
    }))
    expect(tampered.status).toBe(400)
    expect(mocks.process).not.toHaveBeenCalled()
  })

  it('ignores events from the other mode', async () => {
    const res = await post(event({ livemode: true }))
    expect(await res.json()).toMatchObject({ ignored: 'mode' })
    expect(mocks.process).not.toHaveBeenCalled()
  })

  it('ignores unhandled types and platform events without an account', async () => {
    expect(await (await post(event({ type: 'customer.created' }))).json()).toMatchObject({ ignored: 'type' })
    expect(await (await post(event({ account: undefined }))).json()).toMatchObject({ ignored: 'type' })
    expect(mocks.process).not.toHaveBeenCalled()
  })

  it('acknowledges a redelivery', async () => {
    mocks.process.mockResolvedValue({ status: 'duplicate' })
    const res = await post(event())
    expect(res.status).toBe(200)
    expect(await res.json()).toMatchObject({ duplicate: true })
  })

  it('answers 500 when handling fails, so Stripe retries', async () => {
    mocks.process.mockResolvedValue({ status: 'failed', error: 'boom' })
    expect((await post(event())).status).toBe(500)
  })
})
