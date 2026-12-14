/**
 * Which booking screens a business needs, from what it actually offers rather than its type
 * (a bakery may sell cake consultations; a "services" business may only take quote requests).
 * The same idea drives the site's Book button (getPrimaryAction): appointment screens appear once
 * the business has an appointment service in its catalog.
 */
export interface BookingOffers {
  /** Has at least one appointment service (archived ones don't count; inactive ones do) */
  appointments: boolean
  /** Has any appointment booking on record (preorders join in Phase 4) */
  hasBookings: boolean
}

/**
 * - `appointments`: Staff and Settings → Booking, needed only to take appointments.
 * - `bookings`: the Bookings page, also kept while past or upcoming bookings exist after the last
 *   appointment service is archived. Phase 4 adds preorders here.
 */
export type BookingNeed = 'appointments' | 'bookings'

export function meetsNeed(need: BookingNeed | undefined, offers: BookingOffers): boolean {
  if (!need) return true
  if (need === 'appointments') return offers.appointments
  return offers.appointments || offers.hasBookings
}
