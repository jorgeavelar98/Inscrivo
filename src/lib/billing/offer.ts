import { z } from 'zod'
import { PLANS, type Plan } from '@/lib/entitlements'
import { isFixedPlan } from './plans'

/**
 * The offer: what the operator set for one business, and the only thing it can subscribe to.
 * A fixed plan carries no amounts (its prices are Stripe's, found by lookup key); a custom one
 * carries the monthly amount and the setup fee (none = null), in integer cents.
 */
export interface Offer {
  plan: Plan
  monthlyCents: number | null
  setupCents: number | null
}

/** Sanity bounds for what an operator types: Stripe charges at least 50 cents; $10,000 is a typo guard. */
export const MIN_MONTHLY_CENTS = 100
export const MAX_AMOUNT_CENTS = 1_000_000

const cents = (min: number) => z.number().int().min(min).max(MAX_AMOUNT_CENTS)

export const offerInputSchema = z
  .object({
    plan: z.enum(PLANS),
    monthlyCents: cents(MIN_MONTHLY_CENTS).nullish(),
    setupCents: cents(0).nullish(),
  })
  .transform((o, ctx): Offer => {
    if (isFixedPlan(o.plan)) {
      // A fixed plan's amounts come from Stripe: typed ones would silently differ from what is charged
      if (o.monthlyCents != null || o.setupCents != null) ctx.addIssue({ code: 'custom', message: 'fixed plans carry no amounts' })
      return { plan: o.plan, monthlyCents: null, setupCents: null }
    }
    if (o.monthlyCents == null) ctx.addIssue({ code: 'custom', path: ['monthlyCents'], message: 'a custom offer needs a monthly amount' })
    return { plan: o.plan, monthlyCents: o.monthlyCents ?? 0, setupCents: o.setupCents ? o.setupCents : null }
  })

/** What a checkout charges, from the offer and (for a fixed plan) the Stripe prices found by lookup key. */
export interface OfferCharges {
  monthlyCents: number
  setupCents: number | null
}

export function offerCharges(offer: Offer, fixed: { monthlyCents: number; setupCents: number | null } | null): OfferCharges | null {
  if (isFixedPlan(offer.plan)) return fixed ? { monthlyCents: fixed.monthlyCents, setupCents: fixed.setupCents } : null
  if (offer.monthlyCents === null) return null
  return { monthlyCents: offer.monthlyCents, setupCents: offer.setupCents }
}

/** The first invoice: the setup fee (if any) on top of the first month. */
export function firstInvoiceCents(charges: OfferCharges): number {
  return charges.monthlyCents + (charges.setupCents ?? 0)
}
