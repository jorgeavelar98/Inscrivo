import 'server-only'
import type { Db } from '@/lib/supabase/types'
import { closureFromRow, upcomingClosures, weekFromRows, type Closure, type WeekHours } from '@/lib/hours/model'
import type { StaffMember } from './model'

const STAFF_COLUMNS = 'id, name, bio, photo, color, sort, is_active, member_id'

function toStaff(r: { id: string; name: string; bio: string | null; photo: string | null; color: string; sort: number; is_active: boolean; member_id: string | null }): StaffMember {
  return { id: r.id, name: r.name, bio: r.bio, photo: r.photo, color: r.color, sort: r.sort, isActive: r.is_active, memberId: r.member_id }
}

export interface StaffListEntry extends StaffMember {
  services: number
  ownHours: boolean
}

/** Every staff member (active or not) for the dashboard list, read with the caller's `ctx.db`. */
export async function getStaffList(db: Db, businessId: string): Promise<StaffListEntry[]> {
  const [staff, services, schedules] = await Promise.all([
    db.from('staff').select(STAFF_COLUMNS).eq('business_id', businessId).order('sort').order('name'),
    db.from('staff_services').select('staff_id, catalog_items!inner(booking_mode, archived_at)').eq('business_id', businessId).eq('catalog_items.booking_mode', 'appointment').is('catalog_items.archived_at', null),
    db.from('schedules').select('staff_id').eq('business_id', businessId).not('staff_id', 'is', null),
  ])
  for (const r of [staff, services, schedules]) if (r.error) throw new Error(`staff list: ${r.error.message}`)
  const count = new Map<string, number>()
  for (const s of services.data ?? []) count.set(s.staff_id, (count.get(s.staff_id) ?? 0) + 1)
  const withHours = new Set((schedules.data ?? []).map((s) => s.staff_id))
  return (staff.data ?? []).map((r) => ({ ...toStaff(r), services: count.get(r.id) ?? 0, ownHours: withHours.has(r.id) }))
}

export interface StaffDetail {
  staff: StaffMember
  /** Their own week, or the business's when they follow it */
  week: WeekHours
  sameAsBusiness: boolean
  timeOff: Closure[]
  /** Appointment services that can be assigned */
  services: { id: string; name: string; isActive: boolean }[]
  offered: string[]
}

export async function getStaffDetail(db: Db, businessId: string, staffId: string, tz: string, today: string): Promise<StaffDetail | null> {
  const [staff, schedules, timeOff, items, offered] = await Promise.all([
    db.from('staff').select(STAFF_COLUMNS).eq('business_id', businessId).eq('id', staffId).maybeSingle(),
    db.from('schedules').select('staff_id, weekday, start_time, end_time').eq('business_id', businessId).or(`staff_id.is.null,staff_id.eq.${staffId}`),
    db.from('time_off').select('id, starts_at, ends_at, reason').eq('business_id', businessId).eq('staff_id', staffId).gt('ends_at', new Date().toISOString()).order('starts_at'),
    db.from('catalog_items').select('id, name, is_active, sort').eq('business_id', businessId).eq('booking_mode', 'appointment').is('archived_at', null).order('sort'),
    db.from('staff_services').select('item_id').eq('staff_id', staffId),
  ])
  for (const r of [staff, schedules, timeOff, items, offered]) if (r.error) throw new Error(`staff detail: ${r.error.message}`)
  if (!staff.data) return null
  const own = (schedules.data ?? []).filter((r) => r.staff_id === staffId)
  const rows = own.length ? own : (schedules.data ?? []).filter((r) => r.staff_id === null)
  return {
    staff: toStaff(staff.data),
    week: weekFromRows(rows.map((r) => ({ weekday: r.weekday, start: r.start_time, end: r.end_time }))),
    sameAsBusiness: own.length === 0,
    timeOff: upcomingClosures((timeOff.data ?? []).map((row) => closureFromRow(row, tz)), today),
    services: (items.data ?? []).map((i) => ({ id: i.id, name: i.name, isActive: i.is_active })),
    offered: (offered.data ?? []).map((o) => o.item_id),
  }
}
