import { PLANS, type Plan } from '@/lib/entitlements'

/**
 * The plans a business can be offered. `basic`, `standard` and `pro` have fixed prices that live
 * in Stripe (found by lookup key, so the same code runs in test and live mode); `custom` is priced
 * per business by the operator and charged as inline prices on one product.
 */
export const FIXED_PLANS = ['basic', 'standard', 'pro'] as const
export type FixedPlan = (typeof FIXED_PLANS)[number]

export function isFixedPlan(plan: Plan): plan is FixedPlan {
  return (FIXED_PLANS as readonly string[]).includes(plan)
}

/** The Stripe lookup keys of a fixed plan's monthly price and its one-time setup fee. */
export const PLAN_LOOKUP_KEYS: Record<FixedPlan, { monthly: string; setup: string }> = {
  basic: { monthly: 'inscrivo_basic_monthly', setup: 'inscrivo_basic_setup' },
  standard: { monthly: 'inscrivo_standard_monthly', setup: 'inscrivo_standard_setup' },
  pro: { monthly: 'inscrivo_pro_monthly', setup: 'inscrivo_pro_setup' },
}

/** The existing Stripe product every custom subscription is charged on. */
export const CUSTOM_PRODUCT_NAME = 'Website Hosting — Custom'

/** The plan a subscription's metadata or price names, or null when it names none of ours. */
export function planFromStripe(input: { metadataPlan?: string | null; lookupKey?: string | null }): Plan | null {
  if (input.metadataPlan && (PLANS as readonly string[]).includes(input.metadataPlan)) return input.metadataPlan as Plan
  const key = input.lookupKey
  if (key) {
    for (const plan of FIXED_PLANS) if (PLAN_LOOKUP_KEYS[plan].monthly === key) return plan
  }
  return null
}
