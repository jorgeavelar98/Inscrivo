import type { GatedTab } from '@/components/dashboard/section-tabs'

/**
 * Settings' tabs, in one list: the tab bar, the section's own redirect and the pages' gates all
 * read it. A new page under /settings is one entry here plus its page.
 */
export const SETTINGS_TABS: readonly GatedTab[] = [
  { path: '/booking', label: (m) => m.nav.bookingSettings, feature: 'bookingRules' },
  { path: '/team', label: (m) => m.settings.tabTeam, feature: 'settings' },
  { path: '/calendar', label: (m) => m.settings.tabCalendar, feature: 'calendarFeeds' },
  { path: '/plan', label: (m) => m.settings.tabPlan, feature: 'plan' },
]
