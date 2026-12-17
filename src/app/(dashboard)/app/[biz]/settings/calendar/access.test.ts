import { describe, expect, it } from 'vitest'
import type { BookingOffers } from '@/lib/booking/offers'
import { calendarStaffFeedsAllowed } from './access'

describe('calendarStaffFeedsAllowed', () => {
  const none: BookingOffers = { appointments: false, hasBookings: false, preorders: false, hasOrders: false }

  it('is false for a food- or quote-only business (no appointment service)', () => {
    expect(calendarStaffFeedsAllowed(none)).toBe(false)
    const preorderOnly: BookingOffers = { ...none, preorders: true }
    expect(calendarStaffFeedsAllowed(preorderOnly)).toBe(false)
    const pastBookingsOnly: BookingOffers = { ...none, hasBookings: true }
    expect(calendarStaffFeedsAllowed(pastBookingsOnly)).toBe(false)
  })

  it('is true once the business offers an appointment service', () => {
    const salon: BookingOffers = { ...none, appointments: true }
    expect(calendarStaffFeedsAllowed(salon)).toBe(true)
  })
})
