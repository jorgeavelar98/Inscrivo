/**
 * Dashboard sections as data. Add a page under app/(dashboard)/app/[biz]/<path> and an entry
 * here; the layout gates it by permission, entitlement and what the business offers. Later phases append entries
 * (calendar, bookings, customers, catalog, staff, hours, booking rules, settings).
 */
import type { IconName } from '@/components/ui/Icon'
import type { Messages } from '@/lib/i18n/messages'
import type { Permission } from '@/lib/rbac'
import type { EntitlementKey } from '@/lib/entitlements'
import type { Vertical } from '@/lib/businesses/model'
import type { BookingNeed } from '@/lib/booking/offers'

export interface NavEntry {
  /** Path under /[biz]; '' is the overview */
  path: string
  icon: IconName
  label: (m: Messages, vertical: Vertical) => string
  permission?: Permission
  entitlement?: Exclude<EntitlementKey, 'staffCount'>
  /** Shown only when the business offers what the page is for (meetsNeed in booking/offers.ts) */
  needs?: BookingNeed
}

export const DASHBOARD_NAV: NavEntry[] = [
  { path: '', icon: 'home', label: (m) => m.nav.overview },
  { path: '/bookings', icon: 'calendar', label: (m) => m.nav.bookings, permission: 'bookings:read', entitlement: 'booking', needs: 'bookings' },
  { path: '/orders', icon: 'bag', label: (m) => m.nav.orders, permission: 'bookings:read', entitlement: 'booking', needs: 'orders' },
  { path: '/catalog', icon: 'list', label: (m, vertical) => (vertical === 'food' ? m.nav.menu : m.nav.catalog), permission: 'catalog:write' },
  { path: '/staff', icon: 'users', label: (m) => m.nav.staff, permission: 'staff:write', entitlement: 'booking', needs: 'appointments' },
  { path: '/hours', icon: 'clock', label: (m) => m.nav.hours, permission: 'hours:write' },
  { path: '/pickup', icon: 'bag', label: (m) => m.nav.pickup, permission: 'hours:write', entitlement: 'booking', needs: 'preorders' },
  { path: '/payments', icon: 'card', label: (m) => m.nav.payments, permission: 'payments:manage', entitlement: 'deposits', needs: 'bookingRules' },
  { path: '/website', icon: 'palette', label: (m) => m.nav.website, permission: 'website:write' },
  { path: '/settings', icon: 'settings', label: (m) => m.nav.settings, permission: 'team:manage' },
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
