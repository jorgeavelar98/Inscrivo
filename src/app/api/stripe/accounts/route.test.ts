import Stripe from 'stripe'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const SECRET = 'whsec_unit_test_only'
const stripe = new Stripe('sk_test_unit_only')

const mocks = vi.hoisted(() => ({
  livemode: false,
  process: vi.fn(async (): Promise<unknown> => ({ status: 'done', outcome: 'account_synced' })),
}))

vi.mock('@/lib/payments/stripe', () => ({
  getStripe: () => ({ stripe, config: { livemode: mocks.livemode, accountEventsSecret: SECRET } }),
}))
vi.mock('@/lib/payments/webhook-events', () => ({ processStripeEvent: mocks.process }))

const { POST } = await import('./route')

function thinEvent(overrides: Record<string, unknown> = {}) {
  return {
    id: 'evt_test_1',
    object: 'v2.core.event',
    type: 'v2.core.account[requirements].updated',
    livemode: false,
    created: '2026-12-14T00:00:00.000Z',
    related_object: { id: 'acct_test_1', type: 'v2.core.account', url: '/v2/core/accounts/acct_test_1' },
    ...overrides,
  }
}

function post(payload: object, opts: { secret?: string; signature?: string | null } = {}) {
  const body = JSON.stringify(payload)
  const signature = opts.signature === undefined
    ? stripe.webhooks.generateTestHeaderString({ payload: body, secret: opts.secret ?? SECRET })
    : opts.signature
  return POST(new Request('http://localhost/api/stripe/accounts', {
    method: 'POST',
    body,
    headers: signature ? { 'stripe-signature': signature } : {},
  }))
}

beforeEach(() => {
  vi.clearAllMocks()
  mocks.livemode = false
  mocks.process.mockResolvedValue({ status: 'done', outcome: 'account_synced' })
})

describe('/api/stripe/accounts', () => {
  it('hands the named account to the event inbox', async () => {
    const res = await post(thinEvent())
    expect(res.status).toBe(200)
    expect(mocks.process).toHaveBeenCalledWith(expect.anything(), {
      id: 'evt_test_1', type: 'v2.core.account[requirements].updated', livemode: false, account: 'acct_test_1',
      ref: { kind: 'account', id: 'acct_test_1' },
    })
  })

  it('refuses a missing or wrong signature', async () => {
    expect((await post(thinEvent(), { signature: null })).status).toBe(400)
    expect((await post(thinEvent(), { secret: 'whsec_other' })).status).toBe(400)
    expect(mocks.process).not.toHaveBeenCalled()
  })

  it('ignores events from the other mode', async () => {
    const res = await post(thinEvent({ livemode: true }))
    expect(await res.json()).toMatchObject({ ignored: 'mode' })
    expect(mocks.process).not.toHaveBeenCalled()
  })

  it('ignores event types it does not handle', async () => {
    const res = await post(thinEvent({ type: 'v2.core.account_person.created' }))
    expect(await res.json()).toMatchObject({ ignored: 'type' })
    expect(mocks.process).not.toHaveBeenCalled()
  })

  it('acknowledges an event already claimed', async () => {
    mocks.process.mockResolvedValue({ status: 'duplicate' })
    expect(await (await post(thinEvent())).json()).toMatchObject({ duplicate: true })
  })

  it('answers 500 when handling fails, so Stripe retries', async () => {
    mocks.process.mockResolvedValue({ status: 'failed', error: 'stripe down' })
    expect((await post(thinEvent())).status).toBe(500)
  })
})
