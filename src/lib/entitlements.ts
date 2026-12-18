/**
 * Plans and what they unlock (decided 2026-12-17, PLAN.md Phase 8). There is no free plan: a
 * business is in `demo` (billing state, src/lib/billing/state.ts) until the operator offers it a
 * plan, and a demo business has the entitlements of the plan it was given. Gate every feature
 * through `getEntitlements`, so a plan change is a data change.
 */
export interface Entitlements {
  /**
   * The website's paid extras (more sections and pages, SEO controls). The basic site editor is
   * open to every plan, so nothing gates on this yet: the first real extra declares its own feature.
   */
  website: boolean
  booking: boolean
  customDomain: boolean
  /** Hide "Powered by Inscrivo" */
  removeBadge: boolean
  /** Card deposits through Stripe Connect */
  deposits: boolean
  /** Priority 24/7 support: shown to operators in /ops, gates nothing in the product */
  prioritySupport: boolean
  /** Max active staff; null = unlimited */
  staffCount: number | null
}

export const PLANS = ['basic', 'standard', 'pro', 'custom'] as const
export type Plan = (typeof PLANS)[number]

/** `basic`: the website only (with its own domain). `standard`: plus booking, preorders and card deposits. */
const BASIC: Entitlements = { website: true, booking: false, customDomain: true, removeBadge: false, deposits: false, prioritySupport: false, staffCount: null }
const STANDARD: Entitlements = { ...BASIC, booking: true, deposits: true }

export const PLAN_ENTITLEMENTS: Record<Plan, Entitlements> = {
  basic: BASIC,
  standard: STANDARD,
  // Standard, plus priority support (custom features are per-business overrides)
  pro: { ...STANDARD, removeBadge: true, prioritySupport: true },
  // Starts from standard; the operator sets the features per business (businesses.entitlements)
  custom: STANDARD,
}

/** Plans stored before billing existed. `free` and `starter` granted everything: that is `custom` now. */
const LEGACY_PLANS: Record<string, Plan> = { free: 'custom', starter: 'standard' }

export function isPlan(value: unknown): value is Plan {
  return typeof value === 'string' && (PLANS as readonly string[]).includes(value)
}

/** The plan a stored value means; anything unknown is `custom` (the default for a business with no plan chosen). */
export function planOf(value: string): Plan {
  return isPlan(value) ? value : LEGACY_PLANS[value] ?? 'custom'
}

export function getEntitlements(plan: string, overrides: unknown): Entitlements {
  const base = PLAN_ENTITLEMENTS[planOf(plan)]
  if (!overrides || typeof overrides !== 'object') return base
  const result = { ...base }
  for (const [key, value] of Object.entries(overrides)) {
    if (key in result && (typeof value === 'boolean' || typeof value === 'number' || value === null)) {
      ;(result as Record<string, unknown>)[key] = value
    }
  }
  return result
}

/**
 * What a locked business (payment overdue, src/lib/billing/lapse.ts) can still use: every service
 * it sells or runs stops (booking and ordering, card deposits), the website and its address stay.
 * Applied once, where a business is built (`toBusiness`), so every check that reads entitlements
 * (booking flow, card rule, dashboard features) stops together.
 */
export function lockedEntitlements(e: Entitlements): Entitlements {
  return { ...e, booking: false, deposits: false }
}

export type EntitlementKey = keyof Entitlements
export function isEntitled(entitlements: Entitlements, key: Exclude<EntitlementKey, 'staffCount'>): boolean {
  return entitlements[key]
}
