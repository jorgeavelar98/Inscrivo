import { describe, expect, it } from 'vitest'
import { getEntitlements } from '@/lib/entitlements'
import type { BusinessBilling } from '@/lib/businesses/model'
import { CUSTOMER_CAPABILITIES, customerAccess, customerNeedsOffers, type CustomerAccessBusiness, type CustomerCapability } from './customer-access'
import type { BookingOffers } from './offers'

const billing = (lockedAt: string | null = null): BusinessBilling => ({ state: 'subscribed', lapseAt: lockedAt, lockedAt, lastLockedAt: null, lockoutDays: null, lockTakesSiteDown: null })
const business = (o: { plan?: string; locked?: boolean; status?: CustomerAccessBusiness['status'] } = {}): CustomerAccessBusiness => ({
  status: o.status ?? 'active',
  grants: getEntitlements(o.plan ?? 'standard', null),
  billing: billing(o.locked ? '2026-12-01T00:00:00Z' : null),
})
const offering: BookingOffers = { appointments: true, hasBookings: true, preorders: false, hasOrders: false }
const nothing: BookingOffers = { appointments: false, hasBookings: false, preorders: false, hasOrders: false }
const all = Object.keys(CUSTOMER_CAPABILITIES) as CustomerCapability[]
const answers = (b: CustomerAccessBusiness, offers = offering) => Object.fromEntries(all.map((c) => [c, customerAccess(b, c, offers)]))

describe('customerAccess', () => {
  it('a paying business on a booking plan lets its customers do everything', () => {
    expect(answers(business())).toEqual({ book: null, view: null, cancel: null, reschedule: null, payHold: null, payLater: null })
  })

  it('a locked business keeps honouring what it took (see and cancel) and stops selling (book, move, take card money)', () => {
    expect(answers(business({ locked: true }))).toEqual({
      book: 'paused',
      view: null,
      cancel: null,
      reschedule: 'paused',
      payHold: 'paused',
      payLater: 'paused',
    })
  })

  it('a plan without booking lets customers see and cancel what they booked before, nothing new', () => {
    expect(answers(business({ plan: 'basic' }))).toEqual({
      book: 'not_offered',
      view: null,
      cancel: null,
      reschedule: 'not_offered',
      payHold: 'not_offered',
      payLater: 'not_offered',
    })
  })

  it('a lock is reported before the plan: paying reopens it', () => {
    expect(customerAccess(business({ plan: 'basic', locked: true }), 'reschedule')).toBe('paused')
    expect(customerAccess(business({ plan: 'basic', locked: true }), 'cancel')).toBeNull()
  })

  it('a suspended business answers like one that is gone, for everything', () => {
    for (const c of all) expect(customerAccess(business({ status: 'suspended' }), c, offering)).toBe('unavailable')
  })

  it('the account list needs something to show: a business that never offered or took a booking has none', () => {
    expect(customerAccess(business(), 'view', nothing)).toBe('not_offered')
    expect(customerAccess(business({ plan: 'basic' }), 'view', { ...nothing, hasOrders: true })).toBeNull()
    // Offers not loaded: fails closed rather than guessing
    expect(customerAccess(business(), 'view')).toBe('not_offered')
    expect(customerNeedsOffers('view')).toBe(true)
    expect(all.filter(customerNeedsOffers)).toEqual(['view'])
  })

  it('only what honours an existing booking survives a lock, so a new entry has to decide', () => {
    expect(all.filter((c) => CUSTOMER_CAPABILITIES[c].whileLocked)).toEqual(['view', 'cancel'])
  })
})
