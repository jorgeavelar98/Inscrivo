import { describe, expect, it } from 'vitest'
import { activeTab } from './active-tab'

const tabs = [{ path: '/home' }, { path: '' }, { path: '/content' }, { path: '/domains' }]
const base = '/test-nails/website'

describe('activeTab', () => {
  it('picks the tab for the current page, the index tab for the section’s own page', () => {
    expect(activeTab(`${base}/home`, base, tabs)?.path).toBe('/home')
    expect(activeTab(`${base}/domains`, base, tabs)?.path).toBe('/domains')
    expect(activeTab(base, base, tabs)?.path).toBe('')
  })

  it('keeps a sub-page under its tab', () => {
    expect(activeTab(`${base}/domains/anything`, base, tabs)?.path).toBe('/domains')
  })

  it('belongs to no tab outside the section', () => {
    expect(activeTab('/test-nails/bookings', base, tabs)).toBeUndefined()
  })

  it('does not match a longer name that merely starts the same', () => {
    expect(activeTab(`${base}/domains-old`, base, tabs)?.path).toBe('')
  })
})
