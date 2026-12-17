/**
 * Plans and what they unlock. Billing doesn't exist yet, so every plan grants everything; gate
 * features through `getEntitlements` now so turning on billing later is a data change.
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
  /** Max active staff; null = unlimited */
  staffCount: number | null
}

export const PLANS = ['free', 'starter', 'pro'] as const
export type Plan = (typeof PLANS)[number]

const ALL: Entitlements = { website: true, booking: true, customDomain: true, removeBadge: false, deposits: true, staffCount: null }

export const PLAN_ENTITLEMENTS: Record<Plan, Entitlements> = {
  free: ALL,
  starter: ALL,
  pro: { ...ALL, removeBadge: true },
}

export function getEntitlements(plan: string, overrides: unknown): Entitlements {
  const base = PLAN_ENTITLEMENTS[(PLANS as readonly string[]).includes(plan) ? (plan as Plan) : 'free']
  if (!overrides || typeof overrides !== 'object') return base
  const result = { ...base }
  for (const [key, value] of Object.entries(overrides)) {
    if (key in result && (typeof value === 'boolean' || typeof value === 'number' || value === null)) {
      ;(result as Record<string, unknown>)[key] = value
    }
  }
  return result
}

export type EntitlementKey = keyof Entitlements
export function isEntitled(entitlements: Entitlements, key: Exclude<EntitlementKey, 'staffCount'>): boolean {
  return entitlements[key]
}
