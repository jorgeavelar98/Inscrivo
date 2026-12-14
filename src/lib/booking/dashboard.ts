import 'server-only'
import { cache } from 'react'
import type { Db } from '@/lib/supabase/types'
import { addDays, type LocalDate } from '@/lib/time'
import type { AuditEntry, BookingStatus, PaymentSnapshot } from './status'
import type { PricingSnapshot } from './pricing'
import type { AnswerSnapshot } from './intake'
import type { BookingOffers } from './offers'

/**
 * Bookings for the dashboard, read with the member's client (RLS: members of the business).
 * Intake files get short-lived signed links from the private bucket.
 */
export interface DashboardBooking {
  id: string
  reference: string
  status: BookingStatus
  startsAt: string
  endsAt: string
  localDate: LocalDate
  staffId: string | null
  staffName: string | null
  staffColor: string | null
  customer: { name: string; email: string | null; phone: string | null }
  serviceName: string
  options: string[]
  totalCents: number
  isEstimate: boolean
  payment: PaymentSnapshot
  notes: string | null
  answers: (AnswerSnapshot & { url: string | null })[]
  audit: AuditEntry[]
  policiesAcceptedAt: string | null
  createdAt: string
}

export type ListFilter = 'upcoming' | 'pending' | 'past' | 'canceled'
export const LIST_FILTERS: ListFilter[] = ['upcoming', 'pending', 'past', 'canceled']

const COLUMNS =
  'id, reference, status, starts_at, ends_at, local_date, staff_id, items_snapshot, pricing_snapshot, payment_snapshot, customer_notes, answers, audit, policies_accepted_at, created_at, customers(name, email, phone), staff(name, color)'
const LIMIT = 200

type Row = {
  id: string
  reference: string
  status: string
  starts_at: string | null
  ends_at: string | null
  local_date: string | null
  staff_id: string | null
  items_snapshot: unknown
  pricing_snapshot: unknown
  payment_snapshot: unknown
  customer_notes: string | null
  answers: unknown
  audit: unknown
  policies_accepted_at: string | null
  created_at: string
  customers: { name: string; email: string | null; phone: string | null } | null
  staff: { name: string; color: string } | null
}

async function toBookings(db: Db, rows: Row[]): Promise<DashboardBooking[]> {
  const files = rows.flatMap((r) => ((r.answers ?? []) as AnswerSnapshot[]).filter((a) => a.type === 'file_upload').map((a) => a.value))
  const urls = new Map<string, string>()
  if (files.length) {
    const { data } = await db.storage.from('booking-uploads').createSignedUrls(files, 3600)
    for (const f of data ?? []) if (f.path && f.signedUrl) urls.set(f.path, f.signedUrl)
  }
  return rows
    .filter((r) => r.starts_at && r.ends_at)
    .map((r) => {
      const items = (r.items_snapshot ?? []) as { name?: string; options?: string[] }[]
      const pricing = (r.pricing_snapshot ?? {}) as Partial<PricingSnapshot>
      const payment = { method: null, depositCents: 0, depositStatus: 'not_required', paidCents: 0, ...(r.payment_snapshot as object) } as PaymentSnapshot
      return {
        id: r.id,
        reference: r.reference,
        status: r.status as BookingStatus,
        startsAt: r.starts_at!,
        endsAt: r.ends_at!,
        localDate: r.local_date ?? r.starts_at!.slice(0, 10),
        staffId: r.staff_id,
        staffName: r.staff?.name ?? null,
        staffColor: r.staff?.color ?? null,
        customer: r.customers ?? { name: '', email: null, phone: null },
        serviceName: items[0]?.name ?? '',
        options: items[0]?.options ?? [],
        totalCents: pricing.totalCents ?? 0,
        isEstimate: pricing.isEstimate ?? false,
        payment,
        notes: r.customer_notes,
        answers: ((r.answers ?? []) as AnswerSnapshot[]).map((a) => ({ ...a, url: a.type === 'file_upload' ? urls.get(a.value) ?? null : null })),
        audit: (r.audit ?? []) as AuditEntry[],
        policiesAcceptedAt: r.policies_accepted_at,
        createdAt: r.created_at,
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
  const { data } = await db.from('bookings').select(COLUMNS).eq('business_id', businessId).eq('id', id).maybeSingle().returns<Row>()
  return data ? (await toBookings(db, [data]))[0] ?? null : null
}

/** Requests waiting for the business's answer (the nav badge). */
export async function countPendingBookings(db: Db, businessId: string): Promise<number> {
  const { count } = await db.from('bookings').select('id', { count: 'exact', head: true }).eq('business_id', businessId).eq('type', 'appointment').eq('status', 'pending')
  return count ?? 0
}

/**
 * What the business offers, for showing booking screens (see offers.ts). Cached per request, so
 * the layout's nav and the page's guard share one lookup.
 */
export const getBookingOffers = cache(async (db: Db, businessId: string): Promise<BookingOffers> => {
  const [items, bookings] = await Promise.all([
    db.from('catalog_items').select('id', { count: 'exact', head: true }).eq('business_id', businessId).eq('booking_mode', 'appointment').is('archived_at', null),
    // Only appointments: the Bookings page shows nothing else yet (imported preorders don't count)
    db.from('bookings').select('id', { count: 'exact', head: true }).eq('business_id', businessId).eq('type', 'appointment'),
  ])
  if (items.error || bookings.error) throw new Error(`booking offers: ${(items.error ?? bookings.error)?.message}`)
  return { appointments: (items.count ?? 0) > 0, hasBookings: (bookings.count ?? 0) > 0 }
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
