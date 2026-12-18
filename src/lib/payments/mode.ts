/**
 * Which Stripe keys this deployment may use. Production (VERCEL_ENV=production) reads the plain
 * names; everything else (local development, tests, Vercel Preview) reads only the `_TEST` names
 * and refuses a live key outright, because `.env.local` also holds the live keys under the plain
 * names. The mode of the key decides `livemode` for every Stripe row we write and read, so a test
 * deployment sharing a database with production never touches live accounts, and the reverse.
 */

export interface StripeConfig {
  secretKey: string
  livemode: boolean
  /** Connect webhook endpoint (events on connected accounts: payments, refunds, disputes) */
  connectWebhookSecret: string | null
  /** v2 event destination for account events (thin events) */
  accountEventsSecret: string | null
  /** The platform's own events endpoint: subscriptions businesses pay Inscrivo (/api/stripe/billing) */
  billingWebhookSecret: string | null
}

export class StripeModeError extends Error {}

type Env = Record<string, string | undefined>

/** 'live' or 'test' from a secret or restricted key's prefix; anything else is refused. */
export function keyMode(key: string): 'live' | 'test' {
  if (/^(sk|rk)_live_/.test(key)) return 'live'
  if (/^(sk|rk)_test_/.test(key)) return 'test'
  throw new StripeModeError('Unrecognized Stripe secret key')
}

/**
 * The Stripe configuration, or null when no key is set (card deposits are then off). Throws when
 * a live key would be used outside production. Never includes the key in an error message.
 */
export function readStripeConfig(env: Env): StripeConfig | null {
  const production = env.VERCEL_ENV === 'production'
  const suffix = production ? '' : '_TEST'
  const secretKey = env[`STRIPE_SECRET_KEY${suffix}`]?.trim()
  if (!secretKey) return null
  const mode = keyMode(secretKey)
  if (mode === 'live' && !production) {
    throw new StripeModeError('Refusing to use a live Stripe key outside production')
  }
  return {
    secretKey,
    livemode: mode === 'live',
    connectWebhookSecret: env[`STRIPE_CONNECT_WEBHOOK_SECRET${suffix}`]?.trim() || null,
    accountEventsSecret: env[`STRIPE_ACCOUNT_EVENTS_SECRET${suffix}`]?.trim() || null,
    billingWebhookSecret: env[`STRIPE_WEBHOOK_SECRET${suffix}`]?.trim() || null,
  }
}

/** An event or object belongs to this deployment only if its mode matches the key's. */
export function sameMode(config: Pick<StripeConfig, 'livemode'>, livemode: boolean): boolean {
  return config.livemode === livemode
}
