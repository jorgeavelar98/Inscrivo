import { describe, expect, it } from 'vitest'
import { keyMode, readStripeConfig, sameMode, StripeModeError } from './mode'

// Fake keys: only the prefixes matter
const TEST = 'sk_test_fake'
const LIVE = 'sk_live_fake'

describe('readStripeConfig', () => {
  it('reads only the _TEST names outside production', () => {
    const config = readStripeConfig({
      STRIPE_SECRET_KEY: LIVE,
      STRIPE_SECRET_KEY_TEST: TEST,
      STRIPE_CONNECT_WEBHOOK_SECRET: 'whsec_live',
      STRIPE_CONNECT_WEBHOOK_SECRET_TEST: 'whsec_test',
      STRIPE_ACCOUNT_EVENTS_SECRET_TEST: 'whsec_acct',
      STRIPE_WEBHOOK_SECRET: 'whsec_billing_live',
      STRIPE_WEBHOOK_SECRET_TEST: 'whsec_billing_test',
    })
    expect(config).toEqual({ secretKey: TEST, livemode: false, connectWebhookSecret: 'whsec_test', accountEventsSecret: 'whsec_acct', billingWebhookSecret: 'whsec_billing_test' })
  })

  it('never falls back to the live key when the test key is missing', () => {
    expect(readStripeConfig({ STRIPE_SECRET_KEY: LIVE })).toBeNull()
    expect(readStripeConfig({ STRIPE_SECRET_KEY: LIVE, VERCEL_ENV: 'preview' })).toBeNull()
  })

  it('refuses a live key put under the test name', () => {
    expect(() => readStripeConfig({ STRIPE_SECRET_KEY_TEST: LIVE })).toThrow(StripeModeError)
    expect(() => readStripeConfig({ STRIPE_SECRET_KEY_TEST: 'rk_live_fake', VERCEL_ENV: 'preview' })).toThrow(StripeModeError)
  })

  it('does not put the key in the error', () => {
    try {
      readStripeConfig({ STRIPE_SECRET_KEY_TEST: 'sk_live_secretvalue' })
    } catch (err) {
      expect(String(err)).not.toContain('secretvalue')
    }
  })

  it('reads the billing endpoint’s secret under its own name, per mode', () => {
    expect(readStripeConfig({ VERCEL_ENV: 'production', STRIPE_SECRET_KEY: LIVE, STRIPE_WEBHOOK_SECRET: 'whsec_billing_live', STRIPE_WEBHOOK_SECRET_TEST: 'whsec_billing_test' })?.billingWebhookSecret).toBe('whsec_billing_live')
    // Another endpoint's secret is never taken for it
    expect(readStripeConfig({ STRIPE_SECRET_KEY_TEST: TEST, STRIPE_CONNECT_WEBHOOK_SECRET_TEST: 'whsec_connect' })?.billingWebhookSecret).toBeNull()
  })

  it('reads the plain names in production, in either mode', () => {
    expect(readStripeConfig({ VERCEL_ENV: 'production', STRIPE_SECRET_KEY: LIVE, STRIPE_SECRET_KEY_TEST: TEST })).toMatchObject({ secretKey: LIVE, livemode: true })
    expect(readStripeConfig({ VERCEL_ENV: 'production', STRIPE_SECRET_KEY: TEST })).toMatchObject({ livemode: false })
    expect(readStripeConfig({ VERCEL_ENV: 'production', STRIPE_SECRET_KEY_TEST: TEST })).toBeNull()
  })

  it('treats a missing webhook secret as null', () => {
    expect(readStripeConfig({ STRIPE_SECRET_KEY_TEST: TEST })).toMatchObject({ connectWebhookSecret: null, accountEventsSecret: null, billingWebhookSecret: null })
  })
})

describe('keyMode', () => {
  it('reads the prefix and refuses anything else', () => {
    expect(keyMode('rk_test_x')).toBe('test')
    expect(keyMode('sk_live_x')).toBe('live')
    expect(() => keyMode('pk_test_x')).toThrow(StripeModeError)
  })
})

describe('sameMode', () => {
  it('matches only the same mode', () => {
    expect(sameMode({ livemode: false }, false)).toBe(true)
    expect(sameMode({ livemode: false }, true)).toBe(false)
  })
})
