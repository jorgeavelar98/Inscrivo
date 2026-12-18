/**
 * Which booking screens a business needs, from what it actually offers rather than its type
 * (a bakery may sell cake consultations; a "services" business may only take quote requests).
 * The same idea drives the site's main button (getPrimaryAction): appointment screens appear once
 * the business has an appointment service in its catalog, order screens once it has a preorder item.
 */
export interface BookingOffers {
  /** Has at least one appointment service (archived ones don't count; inactive ones do) */
  appointments: boolean
  /** Has any appointment booking on record */
  hasBookings: boolean
  /** Has at least one pickup preorder item (archived ones don't count; inactive ones do) */
  preorders: boolean
  /** Has any preorder on record (including ones imported from Preordy) */
  hasOrders: boolean
}

/**
 * - `appointments`: Staff, needed only to take appointments.
 * - `bookings`: the Bookings page, also kept while past or upcoming bookings exist after the last
 *   appointment service is archived.
 * - `preorders`: Pickup times, needed only to take preorders.
 * - `orders`: the Orders page, kept while orders exist (like `bookings`).
 * - `bookingRules`: Settings → Booking (policies, deposits, payment methods), for either.
 * - `customers`: a customer's own bookings (/account), while the business offers either kind or
 *   has any on record, whatever its plan says now (bookings outlive it).
 */
export type BookingNeed = 'appointments' | 'bookings' | 'preorders' | 'orders' | 'bookingRules' | 'customers'

export function meetsNeed(need: BookingNeed | undefined, offers: BookingOffers): boolean {
  switch (need) {
    case undefined:
      return true
    case 'appointments':
      return offers.appointments
    case 'bookings':
      return offers.appointments || offers.hasBookings
    case 'preorders':
      return offers.preorders
    case 'orders':
      return offers.preorders || offers.hasOrders
    case 'bookingRules':
      return offers.appointments || offers.preorders
    case 'customers':
      return meetsNeed('bookings', offers) || meetsNeed('orders', offers)
  }
}
