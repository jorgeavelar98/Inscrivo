import { describe, expect, it } from 'vitest'
import type { Messages } from '@/lib/i18n/messages'
import { firstAllowedTab, tabFeatures, tabLinks, visibleTabs, type GatedTab } from './section-tabs'

const label = (path: string) => () => path.slice(1)
const TABS: GatedTab[] = [
  { path: '/booking', label: label('/booking'), feature: 'bookingRules' },
  { path: '/team', label: label('/team'), feature: 'settings' },
  { path: '/about', label: label('/about') },
  { path: '/calendar', label: label('/calendar'), feature: 'calendarFeeds' },
  { path: '/more', label: label('/more'), feature: 'settings' },
]

describe('section tabs', () => {
  it('lists each feature once, skipping tabs without one', () => {
    expect(tabFeatures(TABS)).toEqual(['bookingRules', 'settings', 'calendarFeeds'])
  })

  it('shows tabs with no feature to everyone and the rest only when allowed', () => {
    expect(visibleTabs(TABS, []).map((t) => t.path)).toEqual(['/about'])
    expect(visibleTabs(TABS, ['settings', 'calendarFeeds']).map((t) => t.path)).toEqual(['/team', '/about', '/calendar', '/more'])
  })

  it('redirects to the first tab the member may open, in the tabs order', () => {
    expect(firstAllowedTab(TABS, ['bookingRules', 'settings'])?.path).toBe('/booking')
    expect(firstAllowedTab(TABS, ['settings'])?.path).toBe('/team')
    expect(firstAllowedTab([{ path: '/x', label: label('/x'), feature: 'settings' }], [])).toBeUndefined()
  })

  it('labels the visible tabs for the tab bar', () => {
    expect(tabLinks(TABS, ['calendarFeeds'], {} as Messages)).toEqual([
      { path: '/about', label: 'about' },
      { path: '/calendar', label: 'calendar' },
    ])
  })
})
