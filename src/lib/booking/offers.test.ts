import { describe, expect, it } from 'vitest'
import { meetsNeed, type BookingOffers } from './offers'

describe('meetsNeed', () => {
  const none: BookingOffers = { appointments: false, hasBookings: false, preorders: false, hasOrders: false }

  it('shows everything without a need', () => {
    expect(meetsNeed(undefined, none)).toBe(true)
  })

  it('hides booking screens from businesses that take neither appointments nor orders (menus, quotes)', () => {
    for (const need of ['appointments', 'bookings', 'preorders', 'orders', 'bookingRules'] as const) expect(meetsNeed(need, none)).toBe(false)
  })

  it('shows appointment screens once an appointment service exists', () => {
    const salon = { ...none, appointments: true }
    expect(meetsNeed('appointments', salon)).toBe(true)
    expect(meetsNeed('bookings', salon)).toBe(true)
    expect(meetsNeed('bookingRules', salon)).toBe(true)
    expect(meetsNeed('preorders', salon)).toBe(false)
    expect(meetsNeed('orders', salon)).toBe(false)
  })

  it('shows order screens and booking rules once a preorder item exists', () => {
    const bakery = { ...none, preorders: true }
    expect(meetsNeed('preorders', bakery)).toBe(true)
    expect(meetsNeed('orders', bakery)).toBe(true)
    expect(meetsNeed('bookingRules', bakery)).toBe(true)
    expect(meetsNeed('appointments', bakery)).toBe(false)
    expect(meetsNeed('bookings', bakery)).toBe(false)
  })

  it('keeps Bookings or Orders (only) while records exist after the last item is archived', () => {
    expect(meetsNeed('bookings', { ...none, hasBookings: true })).toBe(true)
    expect(meetsNeed('appointments', { ...none, hasBookings: true })).toBe(false)
    expect(meetsNeed('orders', { ...none, hasOrders: true })).toBe(true)
    expect(meetsNeed('preorders', { ...none, hasOrders: true })).toBe(false)
  })
})
