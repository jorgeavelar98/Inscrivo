/**
 * One checked place for every gated dashboard feature: the member's permission, the business's
 * entitlement, and what it offers (BookingNeed). A page or nav entry names the feature instead of
 * repeating the three checks by hand, which is how `/staff` once required the `booking`
 * entitlement in the nav but not on the server or in its own action. `src/lib/auth/access.ts`
 * exposes this as `ctx.allows(feature)`, loading booking offers only when the feature needs them.
 */
import { meetsNeed, type BookingNeed, type BookingOffers } from '@/lib/booking/offers'
import type { Entitlements, EntitlementKey } from '@/lib/entitlements'
import { hasPermission, type Permission, type Role } from '@/lib/rbac'

export interface FeatureSpec {
  permission?: Permission
  entitlement?: Exclude<EntitlementKey, 'staffCount'>
  /** Shown only once the business actually offers what the feature is for (see booking/offers.ts) */
  needs?: BookingNeed
}

// `as const` only to derive the Feature key union below; FEATURES itself is widened to
// Record<Feature, FeatureSpec> so every entry reads the same shape, optional fields included.
const FEATURE_KEYS = {
  bookings: { permission: 'bookings:read', entitlement: 'booking', needs: 'bookings' },
  orders: { permission: 'bookings:read', entitlement: 'booking', needs: 'orders' },
  catalog: { permission: 'catalog:write' },
  staff: { permission: 'staff:write', entitlement: 'booking', needs: 'appointments' },
  hours: { permission: 'hours:write' },
  pickup: { permission: 'hours:write', entitlement: 'booking', needs: 'preorders' },
  /** Settings → Booking rules, for either appointments or preorders */
  bookingRules: { permission: 'settings:write', entitlement: 'booking', needs: 'bookingRules' },
  payments: { permission: 'payments:manage', entitlement: 'deposits', needs: 'bookingRules' },
  /** The free mini-site editor. The `website` entitlement (the paid extras) gates nothing here: an extra declares its own feature. */
  website: { permission: 'website:write' },
  /** Website → Domains and the business's own `<slug>.<root>` address: every plan may rename it */
  domains: { permission: 'domains:manage' },
  /** Bringing a domain of the owner's own (add, check, make primary, remove) */
  customDomain: { permission: 'domains:manage', entitlement: 'customDomain' },
  /**
   * Acting on a booking or order that exists (confirm, decline, cancel, complete, price): needs the
   * booking entitlement but not what the business offers now, since its bookings outlive its
   * services. The permission varies per action, so actions pass it in their gate.
   */
  manageBookings: { permission: 'bookings:manage', entitlement: 'booking' },
  /** Settings → Calendar: feed links for what the business has booked */
  calendarFeeds: { permission: 'settings:write', entitlement: 'booking' },
  settings: { permission: 'team:manage' },
  /** Settings → Plan: the subscription. Owners only; the one feature a locked business keeps (see src/lib/auth/access.ts). */
  plan: { permission: 'billing:manage' },
} as const satisfies Record<string, FeatureSpec>

export type Feature = keyof typeof FEATURE_KEYS
export const FEATURES: Record<Feature, FeatureSpec> = FEATURE_KEYS

/** A business with nothing to offer yet: safe to pass when the feature declares no `needs`. */
const NO_OFFERS: BookingOffers = { appointments: false, hasBookings: false, preorders: false, hasOrders: false }

/**
 * What a feature asks before it looks at what the business offers: the member's permission (the
 * feature's own, or `permission` for an action whose permission varies) and the business's
 * entitlement. Split out so `ctx.allows` can skip the offers query when this already says no.
 */
export function featureGranted(feature: Feature, ctx: { role: Role; entitlements: Entitlements }, permission?: Permission): boolean {
  const spec: FeatureSpec = FEATURES[feature]
  const needed = permission ?? spec.permission
  if (needed && !hasPermission(ctx.role, needed)) return false
  return !spec.entitlement || ctx.entitlements[spec.entitlement]
}

/**
 * The full check for a gated feature. Pure, so the nav and a page can't drift from each other or
 * from the action behind it (see `ctx.allows` in auth/access.ts, which is the async form that
 * fetches `offers` only when the feature needs them).
 */
export function featureAllowed(feature: Feature, ctx: { role: Role; entitlements: Entitlements; offers?: BookingOffers }, permission?: Permission): boolean {
  return featureGranted(feature, ctx, permission) && meetsNeed(FEATURES[feature].needs, ctx.offers ?? NO_OFFERS)
}

/** Whether resolving `feature` needs the business's booking offers (skip the query otherwise). */
export function featureNeedsOffers(feature: Feature): boolean {
  return FEATURES[feature].needs !== undefined
}
