import type { Business } from '@/lib/businesses/model'
import type { Permission } from '@/lib/rbac'

/** Settings → Calendar, in the tabs and on the page alike: owners and admins of a business that takes bookings */
export function calendarFeedsAllowed(business: Pick<Business, 'entitlements'>, can: (p: Permission) => boolean): boolean {
  return business.entitlements.booking && can('settings:write')
}
