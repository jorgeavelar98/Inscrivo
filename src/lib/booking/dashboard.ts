import 'server-only'
import { cardSummary, type CardSummary, type PaymentRowLite } from '@/lib/payments/summary'
import { stripeMode } from '@/lib/payments/stripe'
import { cache } from 'react'
import type { Db } from '@/lib/supabase/types'
import { maybeOne } from '@/lib/supabase/read'
import { addDays, type LocalDate } from '@/lib/time'
import type { AuditEntry, BookingStatus, PaymentSnapshot } from './status'
import type { PricingSnapshot } from './pricing'
import { answerFiles, type AnswerSnapshot } from './intake'
import type { BookingOffers } from './offers'
import { PREP_STATUSES, readSnapshotLines, type SnapshotLine } from './prep'
import { isLocale, type Locale } from '@/lib/i18n/locale'

/**
 * Bookings for the dashboard, read with the member's client (RLS: members of the business).
 * Intake files get short-lived signed links from the private bucket.
 */
export interface DashboardBooking {
  id: string
  type: 'appointment' | 'preorder'
  reference: string
  status: BookingStatus
  startsAt: string
  endsAt: string
  localDate: LocalDate
  staffId: string | null
  staffName: string | null
  staffColor: string | null
  /** `locale`: the language they booked in (customers.locale), null for customers from before it was stored */
  customer: { name: string; email: string | null; phone: string | null; locale: Locale | null }
  /** The first line's; orders have several (lines) */
  serviceName: string
  options: string[]
  lines: SnapshotLine[]
  /** Pickup orders: the window, and the price the business set on an estimate */
  windowId: string | null
  adjustment: PricingSnapshot['adjustment'] | null
  /** The deposit rule the order was priced with (an item's own rule can beat the business's) */
  depositRule: PricingSnapshot['depositRule'] | null
  totalCents: number
  isEstimate: boolean
  payment: PaymentSnapshot
  notes: string | null
  /** File answers carry a signed link per file (in order; null when it couldn't be signed) */
  answers: (AnswerSnapshot & { urls: (string | null)[] })[]
  audit: AuditEntry[]
  policiesAcceptedAt: string | null
  createdAt: string
  /** A card hold's end (awaiting_payment) */
  holdExpiresAt: string | null
  /** The card deposit paid for it, with refunds and any dispute */
  card: CardSummary | null
  /** Bumped by every change (bookings.version): owner actions send the one they showed, and the database refuses if it moved */
  version: number
}

export type ListFilter = 'upcoming' | 'pending' | 'past' | 'canceled'
export const LIST_FILTERS: ListFilter[] = ['upcoming', 'pending', 'past', 'canceled']

const COLUMNS =
  'id, type, reference, status, starts_at, ends_at, local_date, staff_id, pickup_window_id, items_snapshot, pricing_snapshot, payment_snapshot, customer_notes, answers, audit, policies_accepted_at, created_at, hold_expires_at, version, customers(name, email, phone, locale), staff(name, color), payments(id, kind, method, status, amount_cents, refunded_cents, dispute_status, unapplied_reason, refund_of, livemode)'
const LIMIT = 200

type Row = {
  id: string
  type: string
  reference: string
  status: string
  starts_at: string | null
  ends_at: string | null
  local_date: string | null
  staff_id: string | null
  pickup_window_id: string | null
  items_snapshot: unknown
  pricing_snapshot: unknown
  payment_snapshot: unknown
  customer_notes: string | null
  answers: unknown
  audit: unknown
  policies_accepted_at: string | null
  created_at: string
  customers: { name: string; email: string | null; phone: string | null; locale: string | null } | null
  staff: { name: string; color: string } | null
  hold_expires_at: string | null
  version: number
  payments: PaymentRowLite[] | null
}

async function toBookings(db: Db, rows: Row[]): Promise<DashboardBooking[]> {
  const files = rows.flatMap((r) => ((r.answers ?? []) as AnswerSnapshot[]).flatMap(answerFiles))
  const urls = new Map<string, string>()
  if (files.length) {
    const { data } = await db.storage.from('booking-uploads').createSignedUrls(files, 3600)
    for (const f of data ?? []) if (f.path && f.signedUrl) urls.set(f.path, f.signedUrl)
  }
  const livemode = stripeMode()
  // Every booking and order has times (new orders need a window; Preordy imports kept theirs)
  return rows
    .filter((r) => r.starts_at && r.ends_at)
    .map((r) => {
      const lines = readSnapshotLines(r.items_snapshot)
      const pricing = (r.pricing_snapshot ?? {}) as Partial<PricingSnapshot>
      const payment = { method: null, depositCents: 0, depositStatus: 'not_required', paidCents: 0, ...(r.payment_snapshot as object) } as PaymentSnapshot
      return {
        id: r.id,
        type: r.type === 'preorder' ? ('preorder' as const) : ('appointment' as const),
        reference: r.reference,
        status: r.status as BookingStatus,
        startsAt: r.starts_at!,
        endsAt: r.ends_at!,
        localDate: r.local_date ?? r.starts_at!.slice(0, 10),
        staffId: r.staff_id,
        staffName: r.staff?.name ?? null,
        staffColor: r.staff?.color ?? null,
        customer: r.customers ? { ...r.customers, locale: isLocale(r.customers.locale) ? r.customers.locale : null } : { name: '', email: null, phone: null, locale: null },
        serviceName: lines[0]?.name ?? '',
        options: lines[0]?.options ?? [],
        lines,
        windowId: r.pickup_window_id,
        adjustment: pricing.adjustment ?? null,
        depositRule: pricing.depositRule ?? null,
        totalCents: pricing.totalCents ?? 0,
        isEstimate: pricing.isEstimate ?? false,
        payment,
        notes: r.customer_notes,
        answers: ((r.answers ?? []) as AnswerSnapshot[]).map((a) => ({ ...a, urls: answerFiles(a).map((path) => urls.get(path) ?? null) })),
        audit: (r.audit ?? []) as AuditEntry[],
        policiesAcceptedAt: r.policies_accepted_at,
        createdAt: r.created_at,
        holdExpiresAt: r.hold_expires_at,
        version: r.version,
        card: cardSummary(r.payments ?? [], livemode),
      }
    })
}

/** The list view: one filter, soonest first for what's ahead, newest first for history. */
export async function listBookings(db: Db, businessId: string, filter: ListFilter, now = new Date()): Promise<DashboardBooking[]> {
  let q = db.from('bookings').select(COLUMNS).eq('business_id', businessId).eq('type', 'appointment')
  const nowIso = now.toISOString()
  switch (filter) {
    case 'upcoming':
      q = q.in('status', ['awaiting_payment', 'pending', 'confirmed']).gte('ends_at', nowIso).order('starts_at', { ascending: true })
      break
    case 'pending':
      q = q.eq('status', 'pending').order('starts_at', { ascending: true })
      break
    case 'past':
      q = q.in('status', ['confirmed', 'completed', 'no_show']).lt('ends_at', nowIso).order('starts_at', { ascending: false })
      break
    case 'canceled':
      q = q.in('status', ['canceled', 'declined', 'expired']).order('starts_at', { ascending: false })
      break
  }
  const { data, error } = await q.limit(LIMIT).returns<Row[]>()
  if (error) throw new Error(`bookings list: ${error.message}`)
  return toBookings(db, data ?? [])
}

export type OrderFilter = 'pending' | 'upcoming' | 'day' | 'past' | 'canceled'
export const ORDER_FILTERS: OrderFilter[] = ['pending', 'upcoming', 'day', 'past', 'canceled']

/**
 * Orders for the list: waiting for an answer, ahead (soonest pickup first), one pickup day, past
 * or canceled (newest first).
 */
export async function listOrders(db: Db, businessId: string, filter: OrderFilter, day: LocalDate, now = new Date()): Promise<DashboardBooking[]> {
  let q = db.from('bookings').select(COLUMNS).eq('business_id', businessId).eq('type', 'preorder')
  const nowIso = now.toISOString()
  switch (filter) {
    case 'pending':
      q = q.eq('status', 'pending').order('starts_at', { ascending: true })
      break
    case 'upcoming':
      q = q.in('status', ['awaiting_payment', 'pending', 'confirmed', 'ready']).gte('ends_at', nowIso).order('starts_at', { ascending: true })
      break
    case 'day':
      q = q.eq('local_date', day).in('status', ['awaiting_payment', 'pending', 'confirmed', 'ready', 'completed', 'no_show']).order('starts_at', { ascending: true })
      break
    case 'past':
      q = q.in('status', ['confirmed', 'ready', 'completed', 'no_show']).lt('ends_at', nowIso).order('starts_at', { ascending: false })
      break
    case 'canceled':
      q = q.in('status', ['canceled', 'declined', 'expired']).order('starts_at', { ascending: false })
      break
  }
  const { data, error } = await q.limit(LIMIT).returns<Row[]>()
  if (error) throw new Error(`orders list: ${error.message}`)
  return toBookings(db, data ?? [])
}

/** One pickup day's orders that still need making, for the prep sheet. */
export async function ordersForDay(db: Db, businessId: string, day: LocalDate): Promise<DashboardBooking[]> {
  const { data, error } = await db
    .from('bookings')
    .select(COLUMNS)
    .eq('business_id', businessId)
    .eq('type', 'preorder')
    .eq('local_date', day)
    .in('status', PREP_STATUSES)
    .order('starts_at', { ascending: true })
    .limit(LIMIT)
    .returns<Row[]>()
  if (error) throw new Error(`orders for day: ${error.message}`)
  return toBookings(db, data ?? [])
}

/** The calendar views: everything still on the books between two local dates. */
export async function bookingsBetween(db: Db, businessId: string, from: LocalDate, to: LocalDate): Promise<DashboardBooking[]> {
  const { data, error } = await db
    .from('bookings')
    .select(COLUMNS)
    .eq('business_id', businessId)
    .eq('type', 'appointment')
    .gte('local_date', from)
    .lte('local_date', to)
    .in('status', ['awaiting_payment', 'pending', 'confirmed', 'completed', 'no_show'])
    .order('starts_at', { ascending: true })
    .limit(LIMIT)
    .returns<Row[]>()
  if (error) throw new Error(`bookings calendar: ${error.message}`)
  return toBookings(db, data ?? [])
}

/** One booking, for the detail panel opened from a link. */
export async function getBooking(db: Db, businessId: string, id: string): Promise<DashboardBooking | null> {
  // A failed read throws: an email built on a missing booking is dropped for good
  const data = await maybeOne(db.from('bookings').select(COLUMNS).eq('business_id', businessId).eq('id', id).maybeSingle().returns<Row>(), 'booking')
  return data ? (await toBookings(db, [data]))[0] ?? null : null
}

/** Requests waiting for the business's answer (the nav badges). */
export async function countPendingBookings(db: Db, businessId: string, type: 'appointment' | 'preorder' = 'appointment'): Promise<number> {
  const { count } = await db.from('bookings').select('id', { count: 'exact', head: true }).eq('business_id', businessId).eq('type', type).eq('status', 'pending')
  return count ?? 0
}

/**
 * What the business offers, for showing booking screens (see offers.ts). Cached per request, so
 * the layout's nav and the page's guard share one lookup.
 */
export const getBookingOffers = cache(async (db: Db, businessId: string): Promise<BookingOffers> => {
  const items = (mode: 'appointment' | 'preorder') =>
    db.from('catalog_items').select('id', { count: 'exact', head: true }).eq('business_id', businessId).eq('booking_mode', mode).is('archived_at', null)
  const bookings = (type: 'appointment' | 'preorder') => db.from('bookings').select('id', { count: 'exact', head: true }).eq('business_id', businessId).eq('type', type)
  const results = await Promise.all([items('appointment'), bookings('appointment'), items('preorder'), bookings('preorder')])
  const failed = results.find((r) => r.error)
  if (failed) throw new Error(`booking offers: ${failed.error?.message}`)
  const [appointments, hasBookings, preorders, hasOrders] = results.map((r) => (r.count ?? 0) > 0)
  return { appointments, hasBookings, preorders, hasOrders }
})

/** Staff and opening hours, for the calendar's columns and visible hours. */
export async function calendarSetup(db: Db, businessId: string) {
  const [staff, schedules] = await Promise.all([
    db.from('staff').select('id, name, color, sort, is_active').eq('business_id', businessId).order('sort'),
    db.from('schedules').select('staff_id, weekday, start_time, end_time').eq('business_id', businessId),
  ])
  return {
    staff: (staff.data ?? []).map((s) => ({ id: s.id, name: s.name, color: s.color, isActive: s.is_active })),
    schedules: (schedules.data ?? []).map((s) => ({ staffId: s.staff_id, weekday: s.weekday, start: s.start_time.slice(0, 5), end: s.end_time.slice(0, 5) })),
  }
}

export function weekStart(date: LocalDate): LocalDate {
  // Weeks start on Monday
  const weekday = new Date(`${date}T00:00:00Z`).getUTCDay()
  return addDays(date, -((weekday + 6) % 7))
}
