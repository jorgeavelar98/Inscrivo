/**
 * What a business lets its **customers** do, one checked place for every customer path — the
 * customer-side twin of `FEATURES` (src/lib/features.ts). Each capability names what it needs of
 * the business: an entitlement its plan grants (`grants`, lock or no lock), whether it survives a
 * lock (`whileLocked`, the one lock rule in src/lib/billing/lock.ts), and what the business offers
 * (`needs`, src/lib/booking/offers.ts). A page, an email, a server action and the card rule name
 * the capability instead of repeating the checks, so they can't disagree about it.
 *
 * The rule behind the table: a business that stops paying, or whose plan no longer includes
 * booking, stops *selling* — new bookings, new times, new card money — but keeps *honouring* what
 * it already took: its customers can still see their bookings and cancel them (and be refunded).
 * A new customer action (a tip, an add-on, a review) is one entry here, and TypeScript makes
 * every caller that maps the capabilities say what it does.
 */
import type { ErrorCode } from '@/lib/actions'
import type { Business } from '@/lib/businesses/model'
import type { EntitlementKey } from '@/lib/entitlements'
import { isLocked, lockAllows } from '@/lib/billing/lock'
import { meetsNeed, type BookingNeed, type BookingOffers } from './offers'

export interface CustomerCapabilitySpec {
  /** What the plan must grant (`Business.grants`) */
  entitlement?: Exclude<EntitlementKey, 'staffCount'>
  /** Still allowed while the business is locked for an unpaid subscription */
  whileLocked?: true
  /** What the business must offer or have on record (pass `offers` to `customerAccess`) */
  needs?: BookingNeed
}

// `as const` only to derive the key union; the table itself is read through the widened type.
const CAPABILITY_KEYS = {
  /** A new booking or order, with its deposit (the booking and order flows) */
  book: { entitlement: 'booking' },
  /** A signed-in customer's list of their own bookings (/account) */
  view: { whileLocked: true, needs: 'customers' },
  /** Cancel a booking or order they hold (the refund the business's rules give goes with it) */
  cancel: { whileLocked: true },
  /** Move an appointment to another open time: a new time is the booking feature itself */
  reschedule: { entitlement: 'booking' },
  /** Finish paying the card deposit a booking is held for (src/lib/payments/owed.ts, `hold`) */
  payHold: { entitlement: 'deposits' },
  /** Pay a deposit the business asked for after booking (`later`) */
  payLater: { entitlement: 'deposits' },
} as const satisfies Record<string, CustomerCapabilitySpec>

export type CustomerCapability = keyof typeof CAPABILITY_KEYS
export const CUSTOMER_CAPABILITIES: Record<CustomerCapability, CustomerCapabilitySpec> = CAPABILITY_KEYS

/**
 * Why a capability is refused, most fundamental first:
 * - `unavailable`: the business is suspended (it answers like one that doesn't exist);
 * - `paused`: it is locked for an unpaid subscription, which pays to reopen;
 * - `not_offered`: its plan doesn't include it, or it offers nothing it applies to.
 */
export type CustomerAccessRefusal = 'unavailable' | 'paused' | 'not_offered'

/**
 * The error a server action answers with for each refusal (clients translate `m.errors[code]`).
 * Neither `paused` nor `not_offered` is in `RECOVERY` (manage.ts): a refresh changes nothing.
 */
export const CUSTOMER_ACCESS_ERRORS: Record<CustomerAccessRefusal, ErrorCode> = {
  unavailable: 'not_found',
  paused: 'paused',
  not_offered: 'not_offered',
}

export type CustomerAccessBusiness = Pick<Business, 'status' | 'grants' | 'billing'>

/** A business offering nothing: what an unloaded `offers` reads as, so a `needs` fails closed. */
const NO_OFFERS: BookingOffers = { appointments: false, hasBookings: false, preorders: false, hasOrders: false }

/** Whether an action's error is the business's own refusal (its lock or plan): no refresh changes it */
export function isBusinessRefusal(code: ErrorCode): boolean {
  return code === CUSTOMER_ACCESS_ERRORS.paused || code === CUSTOMER_ACCESS_ERRORS.not_offered
}

/** Whether a refusal is the business's own (its lock, plan or status) rather than the booking's */
export function isAccessRefusal(reason: string): reason is CustomerAccessRefusal {
  return reason in CUSTOMER_ACCESS_ERRORS
}

/** Whether the business deals with customers at all: a suspended one answers like one that is gone. */
export function servesCustomers(business: { status: string }): boolean {
  return business.status !== 'suspended'
}

/** Null when the business lets its customers do this now; otherwise why not. Pure. */
export function customerAccess(business: CustomerAccessBusiness, capability: CustomerCapability, offers?: BookingOffers): CustomerAccessRefusal | null {
  const spec = CUSTOMER_CAPABILITIES[capability]
  if (!servesCustomers(business)) return 'unavailable'
  if (!lockAllows(spec, isLocked(business.billing))) return 'paused'
  if (spec.entitlement && !business.grants[spec.entitlement]) return 'not_offered'
  if (spec.needs && !meetsNeed(spec.needs, offers ?? NO_OFFERS)) return 'not_offered'
  return null
}

/** Whether checking `capability` needs the business's booking offers (skip the query otherwise). */
export function customerNeedsOffers(capability: CustomerCapability): boolean {
  return CUSTOMER_CAPABILITIES[capability].needs !== undefined
}
