import { describe, expect, it } from 'vitest'
import { hrefPath, isAppHref, pendingSearchState, searchHref } from './navigation'

describe('isAppHref', () => {
  it('accepts root-relative paths only', () => {
    expect(isAppHref('/orders?tab=prep')).toBe(true)
    expect(isAppHref('//evil.com')).toBe(false)
    expect(isAppHref('/\\evil.com')).toBe(false)
    expect(isAppHref('https://example.com')).toBe(false)
    expect(isAppHref('#top')).toBe(false)
    expect(isAppHref('mailto:a@b.c')).toBe(false)
  })
})

describe('hrefPath', () => {
  it('drops the query and hash', () => {
    expect(hrefPath('/biz/orders?tab=prep#x')).toBe('/biz/orders')
    expect(hrefPath('/about#team')).toBe('/about')
    expect(hrefPath('?tab=prep')).toBe('/')
  })

  it('strips internal prefixes', () => {
    expect(hrefPath('/app/biz/orders')).toBe('/biz/orders')
    expect(hrefPath('/s/test-nails/services')).toBe('/services')
  })
})

describe('pendingSearchState', () => {
  const current = { tab: 'list', filter: 'pending', date: '2026-12-14' }

  it('is the server state when nothing is pending', () => {
    expect(pendingSearchState(current, null, '/biz/orders')).toBe(current)
  })

  it('takes the pending link’s values for the same page', () => {
    expect(pendingSearchState(current, '/biz/orders?tab=prep&date=2026-12-15', '/biz/orders')).toEqual({ tab: 'prep', filter: 'pending', date: '2026-12-15' })
  })

  it('ignores links to other pages and unknown keys', () => {
    expect(pendingSearchState(current, '/biz/bookings?tab=prep', '/biz/orders')).toBe(current)
    expect(pendingSearchState(current, '/biz/orders?other=1', '/biz/orders')).toEqual(current)
  })

  it('compares visible paths', () => {
    expect(pendingSearchState(current, '/biz/orders?tab=prep', '/app/biz/orders').tab).toBe('prep')
  })
})

describe('searchHref', () => {
  it('applies the patch and keeps the rest', () => {
    expect(searchHref('/biz/orders', { tab: 'list', filter: 'pending' }, { filter: 'past' })).toBe('/biz/orders?tab=list&filter=past')
  })

  it('keeps only the keys the new state uses', () => {
    const keep = (next: { view: string; filter: string; date: string }) => (next.view === 'list' ? (['view', 'filter'] as const) : (['view', 'date'] as const))
    const state = { view: 'day', filter: 'upcoming', date: '2026-12-14' }
    expect(searchHref('/b', state, { view: 'list' }, keep)).toBe('/b?view=list&filter=upcoming')
    expect(searchHref('/b', state, { date: '2026-12-15' }, keep)).toBe('/b?view=day&date=2026-12-15')
  })

  it('leaves empty values out', () => {
    expect(searchHref('/biz/orders', { tab: 'list', date: '', filter: 'x' }, { filter: undefined })).toBe('/biz/orders?tab=list')
    expect(searchHref('/biz/orders', { tab: '' }, {})).toBe('/biz/orders')
  })
})
