/**
 * The Business as application code sees it: JSON columns parsed and defaulted. Every server path
 * that loads a business row maps it through `toBusiness`.
 */
import type { Tables } from '@/lib/db/types'
import { parseBrand, type Brand } from '@/lib/branding/schema'
import { parseSite, contactSchema, addressSchema, type SiteContent, type Contact, type Address } from '@/lib/site/schema'
import { parseBookingSettings, type BookingSettings } from '@/lib/booking/settings'
import { getEntitlements, lockedEntitlements, type Entitlements } from '@/lib/entitlements'
import { isBillingState, type BillingState } from '@/lib/billing/state'
import type { Locale } from '@/lib/i18n/locale'

export const VERTICALS = ['food', 'beauty', 'services', 'other'] as const
export type Vertical = (typeof VERTICALS)[number]

export interface Business {
  id: string
  slug: string
  name: string
  vertical: Vertical
  industry: string | null
  timezone: string
  locale: Locale
  contact: Contact
  address: Address
  brand: Brand
  site: SiteContent
  bookingSettings: BookingSettings
  plan: string
  /**
   * What the business's plan and the operator's overrides give it, lock or no lock. Read by the
   * member's own dashboard (a locked dashboard is read-only, not empty: requireBusinessAccess
   * refuses its writes) and by the customer capabilities (src/lib/booking/customer-access.ts),
   * which decide what a lock refuses one action at a time.
   */
  grants: Entitlements
  /**
   * What the business sells to the public now: `grants` minus everything a lock stops
   * (`lockedEntitlements`). Every public read uses this, so a locked business fails closed.
   */
  entitlements: Entitlements
  /** Billing facts (src/lib/billing/lock.ts): state, overdue clock, lock, and the operator's per-business settings */
  billing: BusinessBilling
  /** Inscrivo's cut of each card deposit, in basis points (0 = none) */
  depositFeeBps: number
  status: 'draft' | 'active' | 'suspended'
  createdAt: string
}

export interface BusinessBilling {
  state: BillingState
  /** ISO timestamps (a business is cached as JSON) */
  lapseAt: string | null
  lockedAt: string | null
  /** The lock most recently lifted, so an "unlocked" email has an occurrence of its own */
  lastLockedAt: string | null
  /** null: the platform default */
  lockoutDays: number | null
  lockTakesSiteDown: boolean | null
}

export const BUSINESS_COLUMNS =
  'id, slug, name, vertical, industry, timezone, locale, contact, address, brand, site, booking_settings, plan, entitlements, status, created_at, business_billing(billing_state, billing_lapse_at, locked_at, last_locked_at, lockout_days, lock_takes_site_down, deposit_fee_bps)'

type BillingRow = Pick<Tables<'business_billing'>, 'billing_state' | 'billing_lapse_at' | 'locked_at' | 'last_locked_at' | 'lockout_days' | 'lock_takes_site_down' | 'deposit_fee_bps'>

export type BusinessRow = Pick<
  Tables<'businesses'>,
  'id' | 'slug' | 'name' | 'vertical' | 'industry' | 'timezone' | 'locale' | 'contact' | 'address' | 'brand' | 'site' | 'booking_settings' | 'plan' | 'entitlements' | 'status' | 'created_at'
> & {
  /** One row per business (a trigger makes it); missing reads as a demo business */
  business_billing?: BillingRow | BillingRow[] | null
}

/** One construction for every reader: the dashboard reads `grants`, everything public `entitlements`. */
export function toBusiness(row: BusinessRow): Business {
  const vertical = (VERTICALS as readonly string[]).includes(row.vertical) ? (row.vertical as Vertical) : 'other'
  const joined = row.business_billing
  const billingRow = Array.isArray(joined) ? joined[0] ?? null : joined ?? null
  const billing: BusinessBilling = {
    state: isBillingState(billingRow?.billing_state) ? billingRow.billing_state : 'demo',
    lapseAt: billingRow?.billing_lapse_at ?? null,
    lockedAt: billingRow?.locked_at ?? null,
    lastLockedAt: billingRow?.last_locked_at ?? null,
    lockoutDays: billingRow?.lockout_days ?? null,
    lockTakesSiteDown: billingRow?.lock_takes_site_down ?? null,
  }
  const grants = getEntitlements(row.plan, row.entitlements)
  return {
    id: row.id,
    slug: row.slug,
    name: row.name,
    vertical,
    industry: row.industry,
    timezone: row.timezone,
    locale: row.locale === 'es' ? 'es' : 'en',
    contact: contactSchema.catch({ email: null, phone: null }).parse(row.contact ?? {}),
    address: addressSchema.catch(addressSchema.parse({})).parse(row.address ?? {}),
    brand: parseBrand(row.brand, vertical),
    site: parseSite(row.site),
    bookingSettings: parseBookingSettings(row.booking_settings),
    plan: row.plan,
    grants,
    entitlements: billing.lockedAt ? lockedEntitlements(grants) : grants,
    billing,
    depositFeeBps: billingRow?.deposit_fee_bps ?? 0,
    status: row.status as Business['status'],
    createdAt: row.created_at,
  }
}
