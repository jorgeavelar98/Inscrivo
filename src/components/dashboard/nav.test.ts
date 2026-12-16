import { describe, expect, it } from 'vitest'
import { DASHBOARD_NAV, MOBILE_TAB_PRIORITY, mobileNavSplit } from './nav'

describe('mobileNavSplit', () => {
  it('gives an appointment business Overview, Bookings, Services and Website as tabs', () => {
    expect(mobileNavSplit(['', '/bookings', '/catalog', '/staff', '/hours', '/website', '/settings'])).toEqual({
      tabs: ['', '/bookings', '/catalog', '/website'],
      more: ['/staff', '/hours', '/settings'],
    })
  })

  it('gives a food business Overview, Orders, Menu and Website as tabs', () => {
    expect(mobileNavSplit(['', '/orders', '/catalog', '/hours', '/pickup', '/website', '/settings'])).toEqual({
      tabs: ['', '/orders', '/catalog', '/website'],
      more: ['/hours', '/pickup', '/settings'],
    })
  })

  it('keeps both inboxes as tabs for a business that takes appointments and orders', () => {
    expect(mobileNavSplit(DASHBOARD_NAV.map((e) => e.path))).toEqual({
      tabs: ['', '/bookings', '/orders', '/catalog'],
      more: ['/staff', '/hours', '/pickup', '/payments', '/website', '/settings'],
    })
  })

  it('gives a quote-only business Hours as its fourth tab', () => {
    expect(mobileNavSplit(['', '/catalog', '/hours', '/website', '/settings'])).toEqual({
      tabs: ['', '/catalog', '/hours', '/website'],
      more: ['/settings'],
    })
  })

  it('shows everything as tabs when a member can open few sections', () => {
    expect(mobileNavSplit(['', '/bookings'])).toEqual({ tabs: ['', '/bookings'], more: [] })
    expect(mobileNavSplit([])).toEqual({ tabs: [], more: [] })
  })

  it('ranks a section missing from the priority list last', () => {
    expect(mobileNavSplit(['', '/new', '/catalog', '/hours', '/settings'])).toEqual({
      tabs: ['', '/catalog', '/hours', '/settings'],
      more: ['/new'],
    })
  })

  it('ranks every dashboard section', () => {
    for (const e of DASHBOARD_NAV) expect(MOBILE_TAB_PRIORITY).toContain(e.path)
  })
})
