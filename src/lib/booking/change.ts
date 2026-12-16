import 'server-only'
import type { Business } from '@/lib/businesses/model'
import type { Json } from '@/lib/db/types'
import { createAdminClient } from '@/lib/supabase/admin'
import { closeUnpayableSessions } from '@/lib/payments/checkout'
import type { AuditEntry, BookingStatus, PaymentSnapshot } from './status'
import type { PricingSnapshot } from './pricing'

/**
 * The one way the app changes a booking's status, price or time (ESLint keeps the database functions'
 * names out of every other file). Each change:
 * - is made on the booking as the caller read it: `expectedStatus`, and `expectedVersion` when
 *   the caller computed something from the row (a payment snapshot, a decision shown to the
 *   owner); the database refuses if the booking changed since (bookings.version);
 * - is followed by closing any open card session the booking can no longer take
 *   (closeUnpayableSessions, a follow-up that never fails the change), so a customer still on
 *   Stripe's page can't pay what is no longer owed.
 * A change comes back as the booking's new version (to chain another change on what was just
 * written), a refusal as the action error code it maps to; anything unexpected throws.
 */
export type ChangeRefusal = 'changed' | 'slot_taken' | 'window_full' | 'daily_cap' | 'not_available' | 'not_found'
export type ChangeResult = { ok: true; version: number } | { ok: false; refusal: ChangeRefusal }

type ChangedBusiness = Pick<Business, 'id' | 'slug'>

function settle(name: string, data: number | null, error: { message: string; code?: string } | null): ChangeResult {
  if (!error) return { ok: true, version: Number(data) }
  const refused = refusal(error)
  if (refused) return { ok: false, refusal: refused }
  throw new Error(`${name}: ${error.message}`)
}

function refusal(error: { message: string; code?: string }): ChangeRefusal | null {
  if (error.message.includes('WRONG_STATUS') || error.message.includes('STALE')) return 'changed'
  if (error.message.includes('SLOT_TAKEN')) return 'slot_taken'
  if (error.message.includes('WINDOW_FULL')) return 'window_full'
  if (error.message.includes('DAILY_CAP_REACHED')) return 'daily_cap'
  // The staff member left the business, or stopped taking bookings, since the times were shown
  if (error.message.includes('STAFF_INVALID')) return 'not_available'
  if (error.code === 'P0002') return 'not_found'
  return null
}

export async function changeBookingStatus(
  business: ChangedBusiness,
  change: { bookingId: string; expectedStatus: BookingStatus; expectedVersion?: number; to: BookingStatus; audit: AuditEntry; payment?: PaymentSnapshot | null },
): Promise<ChangeResult> {
  const { data, error } = await createAdminClient().rpc('transition_booking', {
    p_booking_id: change.bookingId,
    p_expected_status: change.expectedStatus,
    p_to_status: change.to,
    p_audit: change.audit as unknown as Json,
    ...(change.payment ? { p_payment: change.payment as unknown as Json } : {}),
    ...(change.expectedVersion !== undefined ? { p_expected_version: change.expectedVersion } : {}),
  })
  const result = settle('change booking', data, error)
  if (result.ok) await closeUnpayableSessions(business, { bookingId: change.bookingId })
  return result
}

export async function changeBookingPrice(
  business: ChangedBusiness,
  change: { bookingId: string; expectedStatus: BookingStatus; expectedVersion: number; pricing: PricingSnapshot; payment: PaymentSnapshot; adjustCents: number; note: string | null; audit: AuditEntry },
): Promise<ChangeResult> {
  const { data, error } = await createAdminClient().rpc('adjust_booking_price', {
    p_booking_id: change.bookingId,
    p_expected_status: change.expectedStatus,
    p_expected_version: change.expectedVersion,
    p_pricing: change.pricing as unknown as Json,
    p_payment: change.payment as unknown as Json,
    p_adjust_cents: change.adjustCents,
    p_note: change.note ?? '',
    p_audit: change.audit as unknown as Json,
  })
  const result = settle('change price', data, error)
  if (result.ok) await closeUnpayableSessions(business, { bookingId: change.bookingId })
  return result
}

/**
 * Moves an appointment to another time (the customer rescheduling): its own length and buffer,
 * the staff member who takes it, and the day. The database refuses a booking that changed since
 * the caller read it, a day at its cap and a time someone else has (reschedule_booking). The
 * status and payment don't change, and open card sessions are checked again like after any change.
 */
export async function changeBookingTime(
  business: ChangedBusiness,
  change: { bookingId: string; expectedVersion: number; staffId: string; startsAt: string; endsAt: string; localDate: string; bufferAfterMin: number; audit: AuditEntry },
): Promise<ChangeResult> {
  const { data, error } = await createAdminClient().rpc('reschedule_booking', {
    p_booking_id: change.bookingId,
    p_expected_version: change.expectedVersion,
    p_staff_id: change.staffId,
    p_starts_at: change.startsAt,
    p_ends_at: change.endsAt,
    p_local_date: change.localDate,
    p_buffer_min: change.bufferAfterMin,
    p_audit: change.audit as unknown as Json,
  })
  const result = settle('move booking', data, error)
  if (result.ok) await closeUnpayableSessions(business, { bookingId: change.bookingId })
  return result
}
