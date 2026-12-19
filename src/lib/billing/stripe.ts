import 'server-only'
import { instanceMemo } from '@/lib/memo'
import Stripe from 'stripe'
import { createAdminClient } from '@/lib/supabase/admin'
import { maybeOne } from '@/lib/supabase/read'
import { PLATFORM } from '@/lib/brand'
import type { StripeHandle } from '@/lib/payments/stripe'
import { CUSTOM_PRODUCT_NAME, PLAN_LOOKUP_KEYS, type FixedPlan } from './plans'

/**
 * The Stripe side of billing: what a business pays Inscrivo is charged on the platform's own
 * account (not a connected one), so none of these calls passes `stripeAccount`. Prices of the
 * fixed plans are found by lookup key (the same keys in test and live mode); a custom
 * subscription is charged on inline prices of one existing product. Nothing here creates a live
 * price, product or portal configuration: in live mode a missing one is `BillingUnavailable`
 * (a step in docs/runbook-phase-8.md), and only test mode makes what it lacks.
 */
export class BillingUnavailable extends Error {}

export const CURRENCY = 'usd'

export interface FixedPrices {
  monthly: { id: string; cents: number }
  setup: { id: string; cents: number } | null
}

/**
 * Stripe's catalog (the fixed plans' prices, the custom product) is the same for every business in
 * a mode and changes only by hand, so it is read once per instance and kept a few minutes: a new
 * or moved price shows within that time, and one not there yet is asked again every time.
 */
const CATALOG_TTL_MS = 10 * 60_000
const fixedPriceMemo = instanceMemo<string, FixedPrices>({ ttlMs: CATALOG_TTL_MS })
const customProductMemo = instanceMemo<boolean, string>({ ttlMs: CATALOG_TTL_MS })

/** A fixed plan's monthly price and its setup fee as Stripe has them now; null when its monthly price isn't there. */
export async function fixedPrices(handle: StripeHandle, plan: FixedPlan): Promise<FixedPrices | null> {
  return fixedPriceMemo(`${handle.config.livemode}:${plan}`, () => readFixedPrices(handle, plan))
}

/** The same, read from Stripe this moment (the marketing site's prices keep their own cache). */
export async function readFixedPrices(handle: StripeHandle, plan: FixedPlan): Promise<FixedPrices | null> {
  const keys = PLAN_LOOKUP_KEYS[plan]
  const { data } = await handle.stripe.prices.list({ lookup_keys: [keys.monthly, keys.setup], active: true, limit: 10 })
  const monthly = data.find((p) => p.lookup_key === keys.monthly)
  const setup = data.find((p) => p.lookup_key === keys.setup)
  if (!monthly || monthly.unit_amount === null || monthly.currency !== CURRENCY || monthly.recurring?.interval !== 'month') return null
  return {
    monthly: { id: monthly.id, cents: monthly.unit_amount },
    setup: setup && setup.unit_amount !== null && setup.currency === CURRENCY && !setup.recurring ? { id: setup.id, cents: setup.unit_amount } : null,
  }
}

/** The product every custom subscription is charged on ("Website Hosting — Custom"). */
export async function customProductId(handle: StripeHandle): Promise<string> {
  const id = await customProductMemo(handle.config.livemode, async () => {
    // Active only: an archived product is never charged on, and a replacement shows within the memo's time
    for await (const product of handle.stripe.products.list({ active: true, limit: 100 })) {
      if (product.name === CUSTOM_PRODUCT_NAME) return product.id
    }
    if (handle.config.livemode) return null
    const made = await handle.stripe.products.create({ name: CUSTOM_PRODUCT_NAME, metadata: { inscrivo: 'custom_plan' } }, { idempotencyKey: 'billing-custom-product' })
    return made.id
  })
  if (!id) throw new BillingUnavailable(`The live product "${CUSTOM_PRODUCT_NAME}" doesn't exist`)
  return id
}

/**
 * The business's Stripe customer in this mode: made once (under an idempotency key and found by
 * its metadata first, so a lost answer never makes a second), then remembered in
 * billing_customers, where a customer id is unique.
 */
export async function ensureCustomer(handle: StripeHandle, business: { id: string; name: string }, email: string | null): Promise<string> {
  const db = createAdminClient()
  const livemode = handle.config.livemode
  const known = await maybeOne(db.from('billing_customers').select('stripe_customer_id').eq('business_id', business.id).eq('livemode', livemode).maybeSingle(), 'billing customer')
  if (known) return known.stripe_customer_id

  let customerId: string | null = null
  const found = await handle.stripe.customers.search({ query: `metadata['business_id']:'${business.id}'`, limit: 1 }).catch(() => null)
  if (found?.data[0]) customerId = found.data[0].id
  customerId ??= (
    await handle.stripe.customers.create(
      { name: business.name, ...(email ? { email } : {}), metadata: { business_id: business.id } },
      { idempotencyKey: `billing-customer:${business.id}:${livemode ? 'live' : 'test'}` },
    )
  ).id

  // Two requests at once both end here: one row wins, both use it
  await db.from('billing_customers').upsert({ business_id: business.id, livemode, stripe_customer_id: customerId }, { onConflict: 'business_id,livemode', ignoreDuplicates: true })
  const stored = await maybeOne(db.from('billing_customers').select('stripe_customer_id').eq('business_id', business.id).eq('livemode', livemode).maybeSingle(), 'billing customer')
  if (!stored) throw new Error('billing customer was not stored')
  return stored.stripe_customer_id
}

/**
 * The Customer Portal configuration made for businesses: card and invoices only, never cancel
 * (an owner contacts us and the operator cancels from /ops). Found by its metadata, so the
 * account's default configuration is never touched. Made in test mode when missing; in live mode
 * it is a runbook step.
 */
export async function portalConfigurationId(handle: StripeHandle): Promise<string> {
  const { data } = await handle.stripe.billingPortal.configurations.list({ active: true, limit: 100 })
  const mine = data.find((c) => c.metadata?.inscrivo === 'billing')
  if (mine) return mine.id
  if (handle.config.livemode) throw new BillingUnavailable('The live Customer Portal configuration for billing is missing')
  const made = await handle.stripe.billingPortal.configurations.create(
    {
      business_profile: { headline: `Manage your ${PLATFORM.name} subscription` },
      features: {
        invoice_history: { enabled: true },
        payment_method_update: { enabled: true },
        customer_update: { enabled: true, allowed_updates: ['email', 'name', 'address', 'phone'] },
        subscription_cancel: { enabled: false },
        subscription_update: { enabled: false },
        subscription_pause: { enabled: false },
      },
      metadata: { inscrivo: 'billing' },
    },
    { idempotencyKey: 'billing-portal-configuration' },
  )
  return made.id
}

/** A Stripe error that says the object isn't there (a subscription deleted, an id from another mode). */
export function isMissing(error: unknown): boolean {
  return error instanceof Stripe.errors.StripeInvalidRequestError && error.code === 'resource_missing'
}

/**
 * What a subscription Checkout session charges, as one string kept in its metadata (`terms`): the
 * offer and its version, the prices (Stripe's ids for a fixed plan, the amounts for a custom one),
 * whether tax is collected, and where it returns to. Two sessions with the same terms are the same
 * page, so a second Subscribe reuses the open one; anything new a session depends on goes in here.
 */
export function checkoutTerms(t: {
  offer: { id: string; version: number }
  prices: { monthly: string | number; setup: string | number | null }
  taxes: boolean
  slug: string
}): string {
  return [`offer=${t.offer.id}@${t.offer.version}`, `monthly=${t.prices.monthly}`, `setup=${t.prices.setup ?? 'none'}`, `tax=${t.taxes ? 1 : 0}`, `to=${t.slug}`].join(';')
}

/**
 * Brings the business's open subscription Checkout pages in line with what it may pay now: every
 * one is closed except, when `keep` is given, the one on those exact terms (checkoutTerms), which
 * is returned for reuse. The one way to do it: starting a checkout (one open at a time, always the
 * current terms) and an operator changing or removing the offer (no `keep`: all close), so an offer
 * change can't leave a payable page behind at last week's price. A session Stripe won't expire
 * (already completing, or no answer) is left alone: the payment it belongs to is read back as an
 * event like any other.
 */
export async function closeOpenSubscriptionSessions(
  handle: StripeHandle,
  customerId: string,
  opts: { keep?: string } = {},
): Promise<{ closed: number; kept: { id: string; url: string } | null }> {
  let closed = 0
  let kept: { id: string; url: string } | null = null
  for await (const open of handle.stripe.checkout.sessions.list({ customer: customerId, status: 'open', limit: 20 })) {
    if (!kept && opts.keep && open.metadata?.terms === opts.keep && open.url) {
      kept = { id: open.id, url: open.url }
      continue
    }
    const expired = await handle.stripe.checkout.sessions.expire(open.id).catch(() => null)
    if (expired) closed++
  }
  return { closed, kept }
}
