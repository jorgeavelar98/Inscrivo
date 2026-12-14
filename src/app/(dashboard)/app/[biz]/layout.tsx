import type { Metadata, Viewport } from 'next'
import { getBusinessContext, getMemberships } from '@/lib/auth/access'
import { DASHBOARD_NAV } from '@/components/dashboard/nav'
import { DashboardShell } from '@/components/dashboard/DashboardShell'
import { marketingUrl } from '@/lib/brand'
import { getSiteUrl } from '@/lib/tenant/resolve'
import { chromeFont, dashboardChromeVars } from '@/lib/branding/chrome'
import { googleFontsHref } from '@/lib/branding/css'
import { mediaUrl } from '@/lib/media'
import { OPS_HOME } from '@/lib/operator-access'
import { hasPermission } from '@/lib/rbac'
import { countPendingBookings, getBookingOffers } from '@/lib/booking/dashboard'
import { meetsNeed } from '@/lib/booking/offers'

/**
 * Draw under the iPhone's rounded corners and home indicator, so the bottom tab bar sits flush
 * with the screen edge; the shell pads by env(safe-area-inset-*) itself (AppShell's bottomNav).
 */
export const viewport: Viewport = { viewportFit: 'cover' }

/** Tabs read "Catalog · <business>", with the business's logo as the icon. */
export async function generateMetadata({ params }: LayoutProps<'/app/[biz]'>): Promise<Metadata> {
  const { business } = await getBusinessContext((await params).biz)
  const icon = mediaUrl(business.brand.logo)
  return {
    // absolute: the business name alone, not "<name> | <platform>" from the parent template
    title: { absolute: business.name, template: `%s · ${business.name}` },
    icons: icon ? { icon } : undefined,
  }
}

/**
 * Frame for one business's dashboard. Access is checked here for drawing the shell, and again
 * by every page (getBusinessContext is cached per request) and server action.
 */
export default async function BusinessLayout({ children, params }: LayoutProps<'/app/[biz]'>) {
  const { biz } = await params
  const { user, business, role, via, db } = await getBusinessContext(biz)
  // One round of queries: the pending counts don't wait for the offers that decide whether they show
  const readsBookings = hasPermission(role, 'bookings:read') && business.entitlements.booking
  const [memberships, offers, appointmentsPending, preordersPending, siteUrl] = await Promise.all([
    getMemberships(user.id),
    getBookingOffers(db, business.id),
    readsBookings ? countPendingBookings(db, business.id) : 0,
    readsBookings ? countPendingBookings(db, business.id, 'preorder') : 0,
    getSiteUrl(business.slug),
  ])
  const allowedPaths = DASHBOARD_NAV.filter(
    (e) =>
      (!e.permission || hasPermission(role, e.permission)) &&
      (!e.entitlement || business.entitlements[e.entitlement]) &&
      meetsNeed(e.needs, offers),
  ).map((e) => e.path)
  const pendingBookings = allowedPaths.includes('/bookings') ? appointmentsPending : 0
  const pendingOrders = allowedPaths.includes('/orders') ? preordersPending : 0
  const current = { slug: business.slug, name: business.name, logoUrl: mediaUrl(business.brand.logo), color: business.brand.palette.primary }
  const businesses = memberships.map((mb) => ({ slug: mb.slug, name: mb.name, logoUrl: mb.logoUrl, color: mb.color }))
  // An operator in support mode isn't a member, so the current business joins their list
  if (!businesses.some((b) => b.slug === business.slug)) businesses.unshift(current)

  return (
    <DashboardShell
      business={current}
      vertical={business.vertical}
      businesses={businesses}
      chromeVars={dashboardChromeVars(business.brand)}
      fontsHref={googleFontsHref([chromeFont(business.brand)])}
      showCredit={!business.entitlements.removeBadge}
      allowedPaths={allowedPaths}
      pendingBookings={pendingBookings}
      pendingOrders={pendingOrders}
      siteUrl={siteUrl}
      via={via}
      opsUrl={marketingUrl(OPS_HOME)}
    >
      {children}
    </DashboardShell>
  )
}
