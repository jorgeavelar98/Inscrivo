import 'server-only'
import { computeAppointmentSlots, horizonEnd, type DaySlots } from '@/lib/availability/appointments'
import type { Business } from '@/lib/businesses/model'
import { createAdminClient } from '@/lib/supabase/admin'
import { localDateOf, type LocalDate } from '@/lib/time'
import { getBookingSetup, getBusyRows, providersForItem } from './data'
import { moveProviders, parseTstzRange, pickStaffForAny, rescheduleAvailabilityInput, type MovedBooking } from './plan'
import type { StaffRow } from './plan'

/**
 * Moving an appointment to another time (the customer rescheduling): where it can go, by the same
 * rules as /book (rescheduleAvailabilityInput), for the visit as it was booked.
 */

export interface MoveSetup {
  booking: MovedBooking & { staffId: string | null; startsAt: string; itemId: string | null }
  /** Its provider while still active */
  own: StaffRow | null
  /** Everyone offering the service now, when that's someone else too ("anyone") */
  anyone: string[] | null
  item: { availableWeekdays: number[] | null; leadTimeMin: number | null } | null
  today: LocalDate
  lastDay: LocalDate
}

export async function loadMoveSetup(business: Pick<Business, 'id' | 'timezone' | 'bookingSettings'>, bookingId: string, now = new Date()): Promise<MoveSetup | null> {
  const { data, error } = await createAdminClient()
    .from('bookings')
    .select('id, type, item_id, staff_id, starts_at, ends_at, blocked_range')
    .eq('business_id', business.id)
    .eq('id', bookingId)
    .maybeSingle()
  if (error) throw new Error(`load booking to move: ${error.message}`)
  if (!data || data.type !== 'appointment' || !data.starts_at || !data.ends_at) return null
  const blocked = parseTstzRange(data.blocked_range as string | null)
  const end = new Date(data.ends_at).getTime()
  const setup = await getBookingSetup(business.id)
  const item = data.item_id ? setup.items.find((i) => i.id === data.item_id) ?? null : null
  const { own, anyone } = moveProviders({ staff: setup.staff, offering: item ? providersForItem(setup, item.id) : [], staffId: data.staff_id })
  return {
    booking: {
      id: data.id,
      itemId: data.item_id,
      staffId: data.staff_id,
      startsAt: data.starts_at,
      durationMin: Math.round((end - new Date(data.starts_at).getTime()) / 60_000),
      bufferAfterMin: blocked ? Math.max(Math.round((new Date(blocked.to).getTime() - end) / 60_000), 0) : 0,
    },
    own,
    anyone,
    item: item ? { availableWeekdays: item.availableWeekdays, leadTimeMin: item.leadTimeMin } : null,
    today: localDateOf(now, business.timezone),
    lastDay: horizonEnd(now, business.timezone, business.bookingSettings.maxDaysAhead),
  }
}

/** The providers a move considers: its own, or anyone (when offered); empty when neither is possible */
export function moveStaff(setup: MoveSetup, anyone: boolean): string[] {
  if (anyone) return setup.anyone ?? []
  return setup.own ? [setup.own.id] : []
}

/** Open times for the move between two local dates */
export async function moveTimes(business: Pick<Business, 'id' | 'timezone' | 'bookingSettings'>, setup: MoveSetup, opts: { from: LocalDate; to: LocalDate; anyone: boolean; now?: Date }): Promise<{ days: DaySlots[]; bookings: Awaited<ReturnType<typeof getBusyRows>>['bookings'] }> {
  const staff = moveStaff(setup, opts.anyone)
  if (!staff.length) return { days: [], bookings: [] }
  const [{ schedules }, busy] = await Promise.all([getBookingSetup(business.id), getBusyRows(business.id, opts.from, opts.to, business.timezone)])
  const days = computeAppointmentSlots(
    rescheduleAvailabilityInput({
      timezone: business.timezone,
      now: opts.now ?? new Date(),
      from: opts.from,
      to: opts.to,
      settings: business.bookingSettings,
      booking: setup.booking,
      item: setup.item,
      providers: staff.map((id) => ({ id })),
      schedules,
      ...busy,
    }),
  )
  return { days, bookings: busy.bookings.filter((b) => b.id !== setup.booking.id) }
}

/** The chosen start, checked against the times as they are now: who takes it and when it ends, or null */
export async function pickMove(business: Pick<Business, 'id' | 'timezone' | 'bookingSettings'>, setup: MoveSetup, opts: { start: string; anyone: boolean; now?: Date }): Promise<{ staffId: string; startsAt: string; endsAt: string; localDate: LocalDate } | null> {
  const now = opts.now ?? new Date()
  const date = localDateOf(new Date(opts.start), business.timezone)
  const { days, bookings } = await moveTimes(business, setup, { from: date, to: date, anyone: opts.anyone, now })
  const startsAt = new Date(opts.start).toISOString()
  const slot = days.find((d) => d.date === date)?.slots.find((s) => s.start === startsAt)
  if (!slot) return null
  const staffId = opts.anyone ? pickStaffForAny(slot.staffIds, bookings, date, now) : setup.own && slot.staffIds.includes(setup.own.id) ? setup.own.id : null
  const endsAt = staffId ? slot.endsByStaff[staffId] : null
  return staffId && endsAt ? { staffId, startsAt, endsAt, localDate: date } : null
}
