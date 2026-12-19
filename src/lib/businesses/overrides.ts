/**
 * The operator's per-business switches (src/lib/businesses/operator-settings.ts) that the /ops
 * panel needs too: which plan features can be overridden one by one, and the bounds the database
 * checks as well (public.operator_update_business, business_billing). Pure, safe in the browser.
 */
import type { EntitlementKey } from '@/lib/entitlements'

/** Features turned on or off per business; `staffCount` is a number of its own */
export const ENTITLEMENT_FLAGS = ['booking', 'deposits', 'customDomain', 'removeBadge', 'prioritySupport', 'website'] as const satisfies readonly Exclude<EntitlementKey, 'staffCount'>[]
export type EntitlementFlag = (typeof ENTITLEMENT_FLAGS)[number]

export const STAFF_LIMIT_MAX = 500
/** The card deposit fee's ceiling, in basis points (25%) */
export const BPS_MAX = 2500

/** What each feature is, for the operator */
export const ENTITLEMENT_LABELS: Record<EntitlementFlag | 'staffCount', { label: string; hint: string }> = {
  booking: { label: 'Booking and preorders', hint: 'Customers book and order online; the owner manages bookings, staff, pickup and booking rules.' },
  deposits: { label: 'Card deposits', hint: 'Customers pay deposits by card (Stripe).' },
  customDomain: { label: 'Own domain', hint: 'The owner brings a domain of their own.' },
  removeBadge: { label: 'Hide the platform badge', hint: 'No “Powered by” line on the site.' },
  prioritySupport: { label: 'Priority support', hint: 'Shown to operators only; gates nothing in the product.' },
  website: { label: 'Website extras', hint: 'Paid site extras. Nothing uses it yet: the site editor is open to every plan.' },
  staffCount: { label: 'Staff limit', hint: 'Most active staff members; empty is the plan’s (unlimited).' },
}
