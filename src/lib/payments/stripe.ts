import 'server-only'
import Stripe from 'stripe'
import { env } from '@/lib/env'
import type { StripeConfig } from './mode'

/**
 * The platform's Stripe client for Connect, or null when no key is configured (card deposits are
 * then off everywhere). Outside production this is always a test-mode key: readStripeConfig
 * refuses a live one. Charges on a business's account pass `{ stripeAccount }` per request.
 */
let cached: { key: string; client: Stripe } | null = null

export interface StripeHandle {
  stripe: Stripe
  config: StripeConfig
}

export function getStripe(): StripeHandle | null {
  const config = env.stripe()
  if (!config) return null
  if (cached?.key !== config.secretKey) {
    cached = {
      key: config.secretKey,
      client: new Stripe(config.secretKey, {
        appInfo: { name: 'platform-connect' },
        maxNetworkRetries: 2,
        timeout: 20_000,
      }),
    }
  }
  return { stripe: cached.client, config }
}

/**
 * This deployment's Stripe mode (true: live keys), or null without Stripe. Every row we read or
 * write for Stripe carries `livemode`, and only rows in this mode are ours to act on.
 */
export function stripeMode(): boolean | null {
  return getStripe()?.config.livemode ?? null
}

/** A short, safe description of a Stripe error for logs: never the request or the key. */
export function stripeErrorSummary(error: unknown): string {
  if (error instanceof Stripe.errors.StripeError) {
    return [error.type, error.code, error.statusCode, error.requestId].filter(Boolean).join(' ')
  }
  return error instanceof Error ? error.name : 'unknown error'
}
