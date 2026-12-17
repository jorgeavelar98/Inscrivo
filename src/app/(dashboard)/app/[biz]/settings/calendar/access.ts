import type { BookingOffers } from '@/lib/booking/offers'

/**
 * Per-staff feeds only make sense once a business takes appointments: a food-only or quote-only
 * business has one staff row (the owner, from onboarding) with nothing of its own to subscribe
 * to, so its feed just repeats "All bookings" under the business's own name.
 */
export function calendarStaffFeedsAllowed(offers: Pick<BookingOffers, 'appointments'>): boolean {
  return offers.appointments
}
