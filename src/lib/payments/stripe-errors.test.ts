import Stripe from 'stripe'
import { describe, expect, it } from 'vitest'
import { stripeRefused } from './stripe-errors'

const raw = (statusCode?: number) => ({ type: 'api_error' as const, message: 'x', ...(statusCode ? { statusCode } : {}) })

describe('stripeRefused', () => {
  it('trusts a clear 4xx refusal', () => {
    expect(stripeRefused(new Stripe.errors.StripeInvalidRequestError(raw(400)))).toBe(true)
    expect(stripeRefused(new Stripe.errors.StripeCardError(raw(402)))).toBe(true)
    expect(stripeRefused(new Stripe.errors.StripePermissionError(raw(403)))).toBe(true)
    expect(stripeRefused(new Stripe.errors.StripeRateLimitError(raw(429)))).toBe(true)
  })

  it('treats anything that may have gone through as unknown', () => {
    expect(stripeRefused(new Stripe.errors.StripeConnectionError(raw()))).toBe(false)
    expect(stripeRefused(new Stripe.errors.StripeAPIError(raw(500)))).toBe(false)
    expect(stripeRefused(new Stripe.errors.StripeIdempotencyError(raw(409)))).toBe(false)
    expect(stripeRefused(new Error('socket hang up'))).toBe(false)
    expect(stripeRefused(null)).toBe(false)
  })
})
