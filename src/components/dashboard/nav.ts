/**
 * Dashboard sections as data. Add a page under app/(dashboard)/app/[biz]/<path> and an entry
 * here, naming the feature it needs (src/lib/features.ts) so the layout, the page and its
 * actions all gate it the same way. Later phases append entries (calendar, customers, …).
 */
import type { IconName } from '@/components/ui/Icon'
import type { Messages } from '@/lib/i18n/messages'
import type { Feature } from '@/lib/features'
import type { Vertical } from '@/lib/businesses/model'

export interface NavEntry {
  /** Path under /[biz]; '' is the overview */
  path: string
  icon: IconName
  label: (m: Messages, vertical: Vertical) => string
  /** The gated feature this page is for (see FEATURES); omitted for pages open to every member */
  feature?: Feature
}

export const DASHBOARD_NAV: NavEntry[] = [
  { path: '', icon: 'home', label: (m) => m.nav.overview },
  { path: '/bookings', icon: 'calendar', label: (m) => m.nav.bookings, feature: 'bookings' },
  { path: '/orders', icon: 'bag', label: (m) => m.nav.orders, feature: 'orders' },
  { path: '/catalog', icon: 'list', label: (m, vertical) => (vertical === 'food' ? m.nav.menu : m.nav.catalog), feature: 'catalog' },
  { path: '/staff', icon: 'users', label: (m) => m.nav.staff, feature: 'staff' },
  { path: '/hours', icon: 'clock', label: (m) => m.nav.hours, feature: 'hours' },
  { path: '/pickup', icon: 'bag', label: (m) => m.nav.pickup, feature: 'pickup' },
  { path: '/payments', icon: 'card', label: (m) => m.nav.payments, feature: 'payments' },
  { path: '/website', icon: 'palette', label: (m) => m.nav.website, feature: 'website' },
  { path: '/settings', icon: 'settings', label: (m) => m.nav.settings, feature: 'settings' },
]

/** Most bottom-bar tabs on phones; the rest of the sections go in the More sheet. */
export const MOBILE_TAB_COUNT = 4

/**
 * Which sections earn a tab on phones, most important first: the day-to-day work (bookings and
 * orders, which carry the pending badges), then what changes often. Paths not listed come last.
 */
export const MOBILE_TAB_PRIORITY = ['', '/bookings', '/orders', '/catalog', '/website', '/hours', '/staff', '/pickup', '/payments', '/settings']

/**
 * Splits the sections a member can open (DASHBOARD_NAV paths, already filtered) into bottom-bar
 * tabs and the More sheet. Both keep the sidebar's order, so tabs read like the sidebar's top.
 */
export function mobileNavSplit(paths: string[]): { tabs: string[]; more: string[] } {
  const rank = (path: string) => {
    const i = MOBILE_TAB_PRIORITY.indexOf(path)
    return i === -1 ? MOBILE_TAB_PRIORITY.length : i
  }
  const chosen = new Set([...paths].sort((a, b) => rank(a) - rank(b)).slice(0, MOBILE_TAB_COUNT))
  return { tabs: paths.filter((p) => chosen.has(p)), more: paths.filter((p) => !chosen.has(p)) }
}
