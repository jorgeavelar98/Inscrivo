import { describe, expect, it } from 'vitest'
import { getEntitlements, type Entitlements } from '@/lib/entitlements'
import type { BookingOffers } from '@/lib/booking/offers'
import { FEATURES, featureAllowed, featureGranted, featureNeedsOffers, type Feature } from './features'

const ALL_ON: Entitlements = getEntitlements('custom', null)
const NONE: BookingOffers = { appointments: false, hasBookings: false, preorders: false, hasOrders: false }
const APPOINTMENTS: BookingOffers = { ...NONE, appointments: true }
const PREORDERS: BookingOffers = { ...NONE, preorders: true }

describe('featureAllowed', () => {
  it('owner passes every feature once the business offers what each needs', () => {
    for (const feature of Object.keys(FEATURES) as Feature[]) {
      const offers = FEATURES[feature].needs === 'preorders' || FEATURES[feature].needs === 'orders' ? PREORDERS : APPOINTMENTS
      expect(featureAllowed(feature, { role: 'owner', entitlements: ALL_ON, offers })).toBe(true)
    }
  })

  it('a member without the permission is refused, even with everything else in place', () => {
    expect(featureAllowed('staff', { role: 'member', entitlements: ALL_ON, offers: APPOINTMENTS })).toBe(false)
    expect(featureAllowed('settings', { role: 'member', entitlements: ALL_ON, offers: NONE })).toBe(false)
  })

  it('an entitlement turned off refuses the feature even with the permission and the offer', () => {
    expect(featureAllowed('staff', { role: 'owner', entitlements: { ...ALL_ON, booking: false }, offers: APPOINTMENTS })).toBe(false)
    expect(featureAllowed('payments', { role: 'owner', entitlements: { ...ALL_ON, deposits: false }, offers: APPOINTMENTS })).toBe(false)
    expect(featureAllowed('customDomain', { role: 'owner', entitlements: { ...ALL_ON, customDomain: false } })).toBe(false)
    expect(featureAllowed('calendarFeeds', { role: 'owner', entitlements: { ...ALL_ON, booking: false } })).toBe(false)
  })

  it('the free site and the business’s own address never depend on the plan', () => {
    const off = { ...ALL_ON, website: false, customDomain: false }
    expect(featureAllowed('website', { role: 'owner', entitlements: off })).toBe(true)
    expect(featureAllowed('domains', { role: 'owner', entitlements: off })).toBe(true)
    expect(featureAllowed('domains', { role: 'member', entitlements: off })).toBe(false)
  })

  it('an action may swap in its own permission, and still needs the feature’s entitlement', () => {
    expect(featureGranted('manageBookings', { role: 'support', entitlements: ALL_ON }, 'bookings:cancel')).toBe(false)
    expect(featureGranted('manageBookings', { role: 'member', entitlements: ALL_ON }, 'bookings:cancel')).toBe(true)
    expect(featureGranted('manageBookings', { role: 'member', entitlements: { ...ALL_ON, booking: false } }, 'bookings:cancel')).toBe(false)
  })

  it('acting on a booking that exists doesn’t depend on what the business offers now', () => {
    expect(featureAllowed('manageBookings', { role: 'owner', entitlements: ALL_ON, offers: NONE })).toBe(true)
  })

  it('refuses a feature the business doesn’t offer yet, entitlement and permission aside', () => {
    expect(featureAllowed('staff', { role: 'owner', entitlements: ALL_ON, offers: NONE })).toBe(false)
    expect(featureAllowed('pickup', { role: 'owner', entitlements: ALL_ON, offers: APPOINTMENTS })).toBe(false)
    expect(featureAllowed('orders', { role: 'owner', entitlements: ALL_ON, offers: APPOINTMENTS })).toBe(false)
  })

  it('a feature with no needs ignores offers entirely (catalog, hours, settings)', () => {
    for (const feature of ['catalog', 'hours', 'settings'] as const) {
      expect(featureAllowed(feature, { role: 'owner', entitlements: ALL_ON })).toBe(true)
    }
  })

  it('a food business keeps Bookings or Orders while records exist, after its last item of that kind is archived', () => {
    expect(featureAllowed('orders', { role: 'owner', entitlements: ALL_ON, offers: { ...NONE, hasOrders: true } })).toBe(true)
    expect(featureAllowed('bookings', { role: 'owner', entitlements: ALL_ON, offers: { ...NONE, hasBookings: true } })).toBe(true)
  })
})

describe('featureNeedsOffers', () => {
  it('is true only for features that declare a need', () => {
    expect(featureNeedsOffers('staff')).toBe(true)
    expect(featureNeedsOffers('bookings')).toBe(true)
    expect(featureNeedsOffers('catalog')).toBe(false)
    expect(featureNeedsOffers('hours')).toBe(false)
    expect(featureNeedsOffers('settings')).toBe(false)
    expect(featureNeedsOffers('website')).toBe(false)
  })
})
