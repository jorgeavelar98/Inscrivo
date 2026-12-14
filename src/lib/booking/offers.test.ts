import { describe, expect, it } from 'vitest'
import { meetsNeed } from './offers'

describe('meetsNeed', () => {
  const none = { appointments: false, hasBookings: false }

  it('shows everything without a need', () => {
    expect(meetsNeed(undefined, none)).toBe(true)
  })

  it('hides appointment screens from businesses without appointment services (restaurants, quotes)', () => {
    expect(meetsNeed('appointments', none)).toBe(false)
    expect(meetsNeed('bookings', none)).toBe(false)
  })

  it('shows them once an appointment service exists', () => {
    const salon = { appointments: true, hasBookings: false }
    expect(meetsNeed('appointments', salon)).toBe(true)
    expect(meetsNeed('bookings', salon)).toBe(true)
  })

  it('keeps Bookings (only) while bookings exist after the last appointment service is archived', () => {
    const archived = { appointments: false, hasBookings: true }
    expect(meetsNeed('bookings', archived)).toBe(true)
    expect(meetsNeed('appointments', archived)).toBe(false)
  })
})
