import 'server-only'
import { cookies, headers } from 'next/headers'
import { createAdminClient } from '@/lib/supabase/admin'
import { maybeOne } from '@/lib/supabase/read'
import { BUSINESS_COLUMNS, toBusiness, type Business, type BusinessRow } from '@/lib/businesses/model'
import { hashToken, isWellFormedToken } from '@/lib/tokens'
import { phoneVerificationEnabled } from '@/lib/platform/settings'
import type { CatalogCategory, CatalogItem } from '@/lib/catalog/schema'
import { isPubliclyListed } from '@/lib/catalog/present'
import { horizonEnd } from '@/lib/availability/appointments'
import { localDateOf } from '@/lib/time'
import { cardAcceptanceCached } from '@/lib/payments/deposit'
import { cardOffered } from '@/lib/payments/owed'
import { SESSION_COOKIE, type Channel } from './verification'
import { getBookingSetup, getOrderSetup, providersForItem } from './data'
import type { BookingSettings } from './settings'
import { holdEnd, type AuditEntry, type BookingStatus, type HoldEnd, type PaymentSnapshot } from './status'
import type { PricingSnapshot } from './pricing'
import { readSnapshotLines, type SnapshotLine } from './prep'
import { bookingIdForToken } from './links'
import { findCustomerByBooker } from './customers'
import { cardSummary, type CardSummary } from '@/lib/payments/summary'
import { stripeMode } from '@/lib/payments/stripe'
import { ActionError } from '@/lib/actions'
import { CUSTOMER_ACCESS_ERRORS, customerAccess, customerNeedsOffers, servesCustomers, type CustomerAccessRefusal, type CustomerCapability } from './customer-access'
import { getBookingOffers } from './dashboard'

/**
 * Server helpers for the public booking flow. It runs without a member session, so it reads and
 * writes with the admin client, and every input is checked here. What the business lets its
 * customers do is `customerAccess` (src/lib/booking/customer-access.ts); the helpers below are
 * that rule with the business read fresh.
 */

/**
 * The business a customer is dealing with, or null when there is none to deal with (missing, or
 * suspended: it answers like one that is gone). Asks nothing else: what the customer may do with
 * it is one capability at a time (`requireCustomer`, `customerRules`, the card rule), so a locked
 * business, or one whose plan dropped booking, still honours the bookings it took.
 */
export async function loadCustomerBusiness(businessId: string): Promise<Business | null> {
  const row = await maybeOne(createAdminClient().from('businesses').select(BUSINESS_COLUMNS).eq('id', businessId).maybeSingle<BusinessRow>(), 'customer business')
  return row && servesCustomers(row) ? toBusiness(row) : null
}

/** The business as the booking and ordering flows need it: taking something new right now. */
export async function loadBookableBusiness(businessId: string): Promise<Business | null> {
  const business = await loadCustomerBusiness(businessId)
  return business && customerAccess(business, 'book') === null ? business : null
}

/**
 * Whether the business lets its customers do `capability` now, reading what it offers only when
 * the capability needs it (like `ctx.allows` in the dashboard).
 */
export async function customerAllows(business: Business, capability: CustomerCapability): Promise<CustomerAccessRefusal | null> {
  const offers = customerNeedsOffers(capability) ? await getBookingOffers(createAdminClient(), business.id) : undefined
  return customerAccess(business, capability, offers)
}

/** For server actions: `customerAllows`, refused with its error code (`paused`, `not_offered`, `not_found`). */
export async function requireCustomer(business: Business, capability: CustomerCapability): Promise<void> {
  const refused = await customerAllows(business, capability)
  if (refused) throw new ActionError(CUSTOMER_ACCESS_ERRORS[refused])
}

export interface VerifiedBooker {
  channel: Channel
  destination: string
}

/** The customer this device verified for this business, if the session is still valid. */
export async function getVerifiedBooker(businessId: string): Promise<VerifiedBooker | null> {
  const token = (await cookies()).get(SESSION_COOKIE)?.value
  if (!isWellFormedToken(token)) return null
  const data = await maybeOne(createAdminClient()
    .from('booking_verifications')
    .select('channel, destination')
    .eq('business_id', businessId)
    .eq('session_hash', hashToken(token))
    .gt('session_expires_at', new Date().toISOString())
    .maybeSingle(), 'verified booker')
  return data ? { channel: data.channel as Channel, destination: data.destination } : null
}

/** A hash of the caller's IP (never stored raw), for per-visitor limits. */
export async function requesterHash(): Promise<string> {
  const h = await headers()
  const ip = h.get('x-forwarded-for')?.split(',')[0]?.trim() || h.get('x-real-ip') || 'unknown'
  return hashToken(`ip:${ip}`)
}

/** A provider as the browser sees it (no internal fields). */
export interface PublicProvider {
  id: string
  name: string
  photo: string | null
  bio: string | null
  color: string
  override: { priceCents: number | null; durationMin: number | null } | null
}

/** Booking rules the browser needs; the owner's notification address stays on the server. */
export type PublicBookingSettings = Omit<BookingSettings, 'notifyOwnerEmail'>

export interface BookingFlowData {
  businessId: string
  businessName: string
  timezone: string
  items: CatalogItem[]
  categories: CatalogCategory[]
  providers: Record<string, PublicProvider[]>
  settings: PublicBookingSettings
  cardAvailable: boolean
  phoneEnabled: boolean
  today: string
  lastDay: string
  initialItemId: string | null
  booker: (VerifiedBooker & { name: string | null; phone: string | null }) | null
}

/**
 * Everything /book needs, or null when the business can't take online bookings. Hidden items
 * stay out of the list but can be booked through their own link (/book/<slug>).
 */
export async function loadBookingFlow(business: Business, slug: string | null): Promise<BookingFlowData | null> {
  if (!business.entitlements.booking) return null
  const setup = await getBookingSetup(business.id)
  const linked = slug ? setup.items.find((i) => i.slug === slug) ?? null : null
  const items = setup.items.filter((i) => isPubliclyListed(i) || i.id === linked?.id)
  if (!items.length) return null
  const providers = Object.fromEntries(
    items.map((i) => [i.id, providersForItem(setup, i.id).map(({ id, name, photo, bio, color, override }) => ({ id, name, photo, bio, color, override }))]),
  )
  const { notifyOwnerEmail: _owner, ...settings } = business.bookingSettings
  void _owner
  const now = new Date()
  return {
    businessId: business.id,
    businessName: business.name,
    timezone: business.timezone,
    items,
    categories: setup.categories,
    providers,
    settings,
    cardAvailable: cardOffered(await cardAcceptanceCached(business)),
    phoneEnabled: await phoneVerificationEnabled(),
    today: localDateOf(now, business.timezone),
    lastDay: horizonEnd(now, business.timezone, business.bookingSettings.maxDaysAhead),
    initialItemId: linked?.id ?? null,
    booker: await bookerProfile(business.id),
  }
}

/** The verified customer's saved name and phone, to fill the details step. */
async function bookerProfile(businessId: string): Promise<BookingFlowData['booker']> {
  const booker = await getVerifiedBooker(businessId)
  if (!booker) return null
  const customer = await findCustomerByBooker(createAdminClient(), businessId, booker)
  return { ...booker, name: customer?.name ?? null, phone: customer?.phone ?? null }
}

export interface OrderFlowData {
  businessId: string
  businessName: string
  timezone: string
  items: CatalogItem[]
  categories: CatalogCategory[]
  settings: PublicBookingSettings
  cardAvailable: boolean
  phoneEnabled: boolean
  today: string
  /** The last day a pickup can be chosen (preorderMaxDaysAhead) */
  lastDay: string
  initialItemId: string | null
  booker: BookingFlowData['booker']
}

/**
 * Everything /order needs, or null when the business can't take pickup orders online (no booking
 * entitlement, nothing orderable, or no pickup times). Hidden items stay out of the menu but can
 * be ordered through their own link (/order/<slug>).
 */
export async function loadOrderFlow(business: Business, slug: string | null): Promise<OrderFlowData | null> {
  if (!business.entitlements.booking) return null
  const setup = await getOrderSetup(business.id)
  if (!setup.windows.length) return null
  const linked = slug ? setup.items.find((i) => i.slug === slug) ?? null : null
  const items = setup.items.filter((i) => isPubliclyListed(i) || i.id === linked?.id)
  if (!items.length) return null
  const { notifyOwnerEmail: _owner, ...settings } = business.bookingSettings
  void _owner
  const now = new Date()
  return {
    businessId: business.id,
    businessName: business.name,
    timezone: business.timezone,
    items,
    categories: setup.categories,
    settings,
    cardAvailable: cardOffered(await cardAcceptanceCached(business)),
    phoneEnabled: await phoneVerificationEnabled(),
    today: localDateOf(now, business.timezone),
    lastDay: horizonEnd(now, business.timezone, business.bookingSettings.preorderMaxDaysAhead),
    initialItemId: linked?.id ?? null,
    booker: await bookerProfile(business.id),
  }
}

/** Can customers order online here? (The site's Order buttons.) */
export async function canOrderOnline(business: Business): Promise<boolean> {
  if (!business.entitlements.booking) return false
  const setup = await getOrderSetup(business.id)
  return setup.windows.length > 0 && setup.items.some(isPubliclyListed)
}

export interface ManagedBooking {
  id: string
  type: 'appointment' | 'preorder'
  reference: string
  status: BookingStatus
  startsAt: string
  endsAt: string
  staffId: string | null
  staffName: string | null
  customerId: string
  serviceName: string
  options: string[]
  /** Every line (orders have several); serviceName and options are the first's */
  lines: SnapshotLine[]
  pricing: PricingSnapshot
  payment: PaymentSnapshot
  /** Its card deposit in this deployment's mode (cardSummary), or null */
  card: CardSummary | null
  /** A booking held for a card payment: when the hold ends */
  holdExpiresAt: string | null
  /** A booking whose card hold ended: how (holdEnd), so the pay page tells it right */
  holdEnd: HoldEnd | null
  /** How many audit entries it has (the next change's email occurrence), never the entries */
  auditLength: number
  updatedAt: string
  /** bookings.version: a customer's change is made only on the booking as their page showed it */
  version: number
}

/**
 * The booking or order behind a manage link (/booking/<token>), only within its own business.
 * Never memoized within a render: the pay page reads it again after applying a payment.
 */
export async function loadBookingByToken(businessId: string, token: string): Promise<ManagedBooking | null> {
  const bookingId = await bookingIdForToken(businessId, token)
  return bookingId ? loadManagedBooking(businessId, bookingId) : null
}

const PAYMENT_COLUMNS = 'id, kind, method, status, amount_cents, refunded_cents, dispute_status, unapplied_reason, refund_of, livemode'

/**
 * A booking or order as its customer sees it, by id within its business: the caller has already
 * checked the customer may open it (a manage link, or their sign-in on /account).
 */
export async function loadManagedBooking(businessId: string, bookingId: string): Promise<ManagedBooking | null> {
  const db = createAdminClient()
  const [{ data, error }, payments] = await Promise.all([
    db
      .from('bookings')
      .select('id, type, reference, status, starts_at, ends_at, staff_id, customer_id, items_snapshot, pricing_snapshot, payment_snapshot, hold_expires_at, audit, updated_at, version')
      .eq('business_id', businessId)
      .eq('id', bookingId)
      .in('type', ['appointment', 'preorder'])
      .abortSignal(new AbortController().signal)
      .maybeSingle(),
    db.from('payments').select(PAYMENT_COLUMNS).eq('business_id', businessId).eq('booking_id', bookingId).abortSignal(new AbortController().signal),
  ])
  if (error) throw new Error(`load booking: ${error.message}`)
  if (payments.error) throw new Error(`load booking payments: ${payments.error.message}`)
  if (!data || !data.starts_at || !data.ends_at) return null
  // Several providers are only named when the business has a choice of them
  const { data: staff } = await db.from('staff').select('id, name').eq('business_id', businessId).eq('is_active', true)
  const lines = readSnapshotLines(data.items_snapshot)
  return {
    id: data.id,
    type: data.type as ManagedBooking['type'],
    reference: data.reference,
    status: data.status as BookingStatus,
    startsAt: data.starts_at,
    endsAt: data.ends_at,
    staffId: data.staff_id,
    staffName: (staff?.length ?? 0) > 1 ? staff?.find((s) => s.id === data.staff_id)?.name ?? null : null,
    customerId: data.customer_id,
    serviceName: lines[0]?.name ?? '',
    options: lines[0]?.options ?? [],
    lines,
    pricing: data.pricing_snapshot as unknown as PricingSnapshot,
    payment: data.payment_snapshot as unknown as PaymentSnapshot,
    // This deployment's Stripe mode only, like every reader of card money
    card: cardSummary(payments.data ?? [], stripeMode()),
    holdExpiresAt: data.hold_expires_at,
    // Derived here, so the customer's pages never get the audit itself
    holdEnd: holdEnd(data.status as BookingStatus, (data.audit ?? []) as unknown as AuditEntry[]),
    auditLength: Array.isArray(data.audit) ? data.audit.length : 0,
    updatedAt: data.updated_at,
    version: data.version,
  }
}
