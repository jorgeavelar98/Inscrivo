'use server'

import { z } from 'zod'
import type Stripe from 'stripe'
import { requireBusinessAccess } from '@/lib/auth/access'
import { ActionError, parseInput, runAction } from '@/lib/actions'
import { appUrl } from '@/lib/brand'
import { getStripe, stripeErrorSummary, type StripeHandle } from '@/lib/payments/stripe'
import { getPlatformSettingsNow } from '@/lib/platform/settings'
import { loadBillingContext } from './data'
import { canSubscribe } from './state'
import { isFixedPlan } from './plans'
import { offerCharges } from './offer'
import { BillingUnavailable, checkoutTerms, closeOpenSubscriptionSessions, CURRENCY, customProductId, ensureCustomer, fixedPrices, portalConfigurationId } from './stripe'
import { createAdminClient } from '@/lib/supabase/admin'
import { maybeOne } from '@/lib/supabase/read'

/**
 * Settings → Plan: what an owner can do about the business's own subscription. Both actions are
 * the owner's alone (`billing:manage`, the `plan` feature), allowed while the business is locked
 * (paying is how it unlocks), and never taken by an operator in support mode: a subscription is
 * the owner's agreement with us, and its card is theirs. What is sold is only what the operator
 * offered (billing_offers), read fresh here; the subscription's state arrives by the billing
 * webhook (src/lib/billing/sync.ts), never from the page the owner returns to.
 */
const businessInput = z.object({ businessId: z.string().uuid() })

/** Stripe, in the mode this deployment's billing runs in (platform_settings.billing_livemode): a subscription of the other mode would never count. */
async function billingStripe(): Promise<StripeHandle> {
  const handle = getStripe()
  if (!handle) throw new ActionError('billing_unavailable')
  if ((await getPlatformSettingsNow()).billingLivemode !== handle.config.livemode) throw new ActionError('billing_unavailable')
  return handle
}

function planUrl(slug: string, query = ''): string {
  return appUrl(`/${slug}/settings/plan${query}`)
}

function unavailable(error: unknown): never {
  if (error instanceof ActionError) throw error
  console.error('[billing]', error instanceof BillingUnavailable ? error.message : stripeErrorSummary(error))
  throw new ActionError('billing_unavailable')
}

/** Starts Stripe Checkout for the plan the operator offered; answers the page to send the owner to. */
export async function startSubscriptionCheckout(input: unknown) {
  return runAction<{ url: string }>(async () => {
    const { businessId } = parseInput(businessInput, input)
    const ctx = await requireBusinessAccess(businessId, { feature: 'plan' })
    if (ctx.via === 'operator') throw new ActionError('owner_only')
    const { business } = ctx
    const handle = await billingStripe()
    const livemode = handle.config.livemode

    const { offer, context } = await loadBillingContext(ctx.db, business, livemode)
    if (!offer) throw new ActionError('no_offer')
    if (!canSubscribe(context)) throw new ActionError('already_subscribed')

    try {
      const fixed = isFixedPlan(offer.plan) ? await fixedPrices(handle, offer.plan) : null
      const charges = offerCharges(offer, fixed ? { monthlyCents: fixed.monthly.cents, setupCents: fixed.setup?.cents ?? null } : null)
      if (!charges) throw new BillingUnavailable(`Offer of ${offer.plan} has no prices`)

      const taxes = (await getPlatformSettingsNow()).stripeTax
      const terms = checkoutTerms({
        offer,
        prices: fixed ? { monthly: fixed.monthly.id, setup: fixed.setup?.id ?? null } : { monthly: charges.monthlyCents, setup: charges.setupCents },
        taxes,
        slug: business.slug,
      })
      const customer = await ensureCustomer(handle, { id: business.id, name: business.name }, ctx.user.email ?? null)
      // One open session at a time, on the current terms: a second Subscribe (Back from Stripe, a
      // double tap, another device) reuses the open page; one on other terms is closed
      const { kept } = await closeOpenSubscriptionSessions(handle, customer, { keep: terms })
      if (kept) return { url: kept.url }

      let lines: Stripe.Checkout.SessionCreateParams.LineItem[]
      if (fixed) {
        lines = [{ price: fixed.monthly.id, quantity: 1 }, ...(fixed.setup ? [{ price: fixed.setup.id, quantity: 1 }] : [])]
      } else {
        const product = await customProductId(handle)
        lines = [
          { quantity: 1, price_data: { currency: CURRENCY, product, unit_amount: charges.monthlyCents, recurring: { interval: 'month' } } },
          ...(charges.setupCents ? [{ quantity: 1, price_data: { currency: CURRENCY, product_data: { name: 'Setup' }, unit_amount: charges.setupCents } }] : []),
        ]
      }
      const metadata = { business_id: business.id, offer_id: offer.id, offer_version: String(offer.version), plan: offer.plan }
      const session = await handle.stripe.checkout.sessions.create(
        {
          mode: 'subscription',
          customer,
          line_items: lines,
          client_reference_id: business.id,
          metadata: { ...metadata, terms },
          subscription_data: { metadata },
          success_url: planUrl(business.slug, '?subscribed=1'),
          cancel_url: planUrl(business.slug),
          ...(taxes ? { automatic_tax: { enabled: true }, customer_update: { address: 'auto', name: 'auto' }, billing_address_collection: 'required' as const } : {}),
        },
        // One key per attempt: the SDK's own retries of this call reuse it (a lost answer makes no
        // second session), and a new Subscribe never replays an answer whose page was closed since
        { idempotencyKey: `billing-checkout:${business.id}:${crypto.randomUUID()}` },
      )
      if (!session.url) throw new BillingUnavailable('Checkout session has no URL')
      return { url: session.url }
    } catch (error) {
      unavailable(error)
    }
  })
}

/** Opens Stripe's Customer Portal (card, invoices; never cancel) for a business that has a Stripe customer. */
export async function openBillingPortal(input: unknown) {
  return runAction<{ url: string }>(async () => {
    const { businessId } = parseInput(businessInput, input)
    const ctx = await requireBusinessAccess(businessId, { feature: 'plan' })
    if (ctx.via === 'operator') throw new ActionError('owner_only')
    const handle = await billingStripe()
    const known = await maybeOne(
      createAdminClient().from('billing_customers').select('stripe_customer_id').eq('business_id', businessId).eq('livemode', handle.config.livemode).maybeSingle(),
      'billing customer',
    )
    if (!known) throw new ActionError('not_found')
    try {
      const configuration = await portalConfigurationId(handle)
      const session = await handle.stripe.billingPortal.sessions.create({ customer: known.stripe_customer_id, configuration, return_url: planUrl(ctx.business.slug) })
      return { url: session.url }
    } catch (error) {
      unavailable(error)
    }
  })
}
