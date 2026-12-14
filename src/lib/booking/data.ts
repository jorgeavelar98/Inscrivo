import 'server-only'
import { unstable_cache } from 'next/cache'
import { createAdminClient } from '@/lib/supabase/admin'
import { tags } from '@/lib/cache'
import { CATEGORY_COLUMNS, ITEM_COLUMNS, toCatalogItem, toCategory } from '@/lib/catalog/model'
import type { CatalogCategory, CatalogItem } from '@/lib/catalog/schema'
import { addDays, zonedInstant, type LocalDate } from '@/lib/time'
import type { BookingStatus } from './status'
import { isBookableAppointment, parseTstzRange, providersFor, type BookingBusyRow, type Provider, type ScheduleRow, type StaffRow, type StaffServiceRow, type TimeOffRow } from './plan'

/** What /book needs that changes only when the owner edits: services, staff, who offers what, hours. */
export interface BookingSetup {
  categories: CatalogCategory[]
  /** Appointment items that can be booked online (listed or reachable by link) */
  items: CatalogItem[]
  staff: StaffRow[]
  staffServices: StaffServiceRow[]
  schedules: ScheduleRow[]
}

export function getBookingSetup(businessId: string): Promise<BookingSetup> {
  return unstable_cache(
    async () => {
      const db = createAdminClient()
      const [categories, items, staff, staffServices, schedules] = await Promise.all([
        db.from('catalog_categories').select(CATEGORY_COLUMNS).eq('business_id', businessId).eq('is_active', true),
        db.from('catalog_items').select(ITEM_COLUMNS).eq('business_id', businessId).eq('booking_mode', 'appointment').eq('is_active', true).is('archived_at', null),
        db.from('staff').select('id, name, photo, bio, color, sort, is_active').eq('business_id', businessId).eq('is_active', true),
        db.from('staff_services').select('staff_id, item_id, price_cents, duration_min').eq('business_id', businessId),
        db.from('schedules').select('staff_id, weekday, start_time, end_time').eq('business_id', businessId),
      ])
      for (const r of [categories, items, staff, staffServices, schedules]) if (r.error) throw new Error(`booking setup: ${r.error.message}`)
      const staffRows: StaffRow[] = (staff.data ?? []).map((s) => ({ id: s.id, name: s.name, photo: s.photo, bio: s.bio, color: s.color, sort: s.sort, isActive: s.is_active }))
      const services: StaffServiceRow[] = (staffServices.data ?? []).map((s) => ({ staffId: s.staff_id, itemId: s.item_id, priceCents: s.price_cents, durationMin: s.duration_min }))
      const catalogItems = (items.data ?? []).map(toCatalogItem).filter((i) => isBookableAppointment(i, providersFor(i.id, staffRows, services).length > 0))
      return {
        categories: (categories.data ?? []).map(toCategory),
        items: catalogItems,
        staff: staffRows,
        staffServices: services,
        schedules: (schedules.data ?? []).map((s) => ({ staffId: s.staff_id, weekday: s.weekday, start: s.start_time, end: s.end_time })),
      }
    },
    ['booking-setup', businessId],
    { tags: [tags.business(businessId)], revalidate: 3600 },
  )()
}

export function providersForItem(setup: BookingSetup, itemId: string): Provider[] {
  return providersFor(itemId, setup.staff, setup.staffServices)
}

/**
 * Live rows that block time between two local dates (never cached: a booking made a second ago
 * must hide its slot). Bookings are matched by local date (for the cap) and by range (for overlap).
 */
export async function getBusyRows(businessId: string, from: LocalDate, to: LocalDate, tz: string): Promise<{ timeOff: TimeOffRow[]; bookings: BookingBusyRow[] }> {
  const db = createAdminClient()
  // A day's working hours can't start before its midnight or end after the next one
  const start = zonedInstant(from, '00:00', tz).toISOString()
  const end = zonedInstant(addDays(to, 1), '00:00', tz).toISOString()
  const range = `[${start},${end})`
  const [timeOff, byRange, byDate] = await Promise.all([
    db.from('time_off').select('staff_id, starts_at, ends_at').eq('business_id', businessId).lt('starts_at', end).gt('ends_at', start),
    db
      .from('bookings')
      .select('id, staff_id, type, status, blocked_range, hold_expires_at, local_date')
      .eq('business_id', businessId)
      .in('status', ['awaiting_payment', 'pending', 'confirmed'])
      .overlaps('blocked_range', range),
    db
      .from('bookings')
      .select('id, staff_id, type, status, blocked_range, hold_expires_at, local_date')
      .eq('business_id', businessId)
      .eq('type', 'appointment')
      .gte('local_date', from)
      .lte('local_date', to)
      .in('status', ['awaiting_payment', 'pending', 'confirmed', 'ready', 'completed']),
  ])
  for (const r of [timeOff, byRange, byDate]) if (r.error) throw new Error(`busy rows: ${r.error.message}`)
  const seen = new Map<string, BookingBusyRow>()
  for (const b of [...(byRange.data ?? []), ...(byDate.data ?? [])]) {
    const r = parseTstzRange(b.blocked_range as string | null)
    seen.set(b.id, {
      staffId: b.staff_id,
      type: b.type as BookingBusyRow['type'],
      status: b.status as BookingStatus,
      blockedFrom: r?.from ?? null,
      blockedTo: r?.to ?? null,
      holdExpiresAt: b.hold_expires_at,
      localDate: b.local_date,
    })
  }
  return {
    timeOff: (timeOff.data ?? []).map((t) => ({ staffId: t.staff_id, startsAt: t.starts_at, endsAt: t.ends_at })),
    bookings: [...seen.values()],
  }
}
