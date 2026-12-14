/**
 * Dashboard sections as data. Add a page under app/(dashboard)/app/[biz]/<path> and an entry
 * here; the shell gates it by permission, entitlement and vertical. Later phases append entries
 * (calendar, bookings, customers, catalog, staff, hours, booking rules, settings).
 */
import type { IconName } from '@/components/ui/Icon'
import type { Messages } from '@/lib/i18n/messages'
import type { Permission } from '@/lib/rbac'
import type { EntitlementKey } from '@/lib/entitlements'
import type { Vertical } from '@/lib/businesses/model'

export interface NavEntry {
  /** Path under /[biz]; '' is the overview */
  path: string
  icon: IconName
  label: (m: Messages, vertical: Vertical) => string
  permission?: Permission
  entitlement?: Exclude<EntitlementKey, 'staffCount'>
}

export const DASHBOARD_NAV: NavEntry[] = [
  { path: '', icon: 'home', label: (m) => m.nav.overview },
  { path: '/bookings', icon: 'calendar', label: (m) => m.nav.bookings, permission: 'bookings:read', entitlement: 'booking' },
  { path: '/catalog', icon: 'list', label: (m, vertical) => (vertical === 'food' ? m.nav.menu : m.nav.catalog), permission: 'catalog:write' },
  { path: '/staff', icon: 'users', label: (m) => m.nav.staff, permission: 'staff:write', entitlement: 'booking' },
  { path: '/hours', icon: 'clock', label: (m) => m.nav.hours, permission: 'hours:write' },
  { path: '/website', icon: 'palette', label: (m) => m.nav.website, permission: 'website:write' },
  { path: '/settings', icon: 'settings', label: (m) => m.nav.settings, permission: 'team:manage' },
]
