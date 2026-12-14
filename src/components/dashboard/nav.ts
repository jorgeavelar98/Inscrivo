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
  { path: '/website', icon: 'palette', label: (m) => m.nav.website, permission: 'website:write' },
  { path: '/settings', icon: 'settings', label: (m) => m.nav.settings, permission: 'team:manage' },
]
