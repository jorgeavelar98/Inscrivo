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
import { featureAllowed } from '@/lib/features'
import { billingBanner } from '@/lib/billing/lock'
import { effectiveLockoutDays } from '@/lib/billing/lapse'
import { loadLapseReason } from '@/lib/billing/data'
import { getPlatformSettings } from '@/lib/platform/settings'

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
  const readsBookings = hasPermission(role, 'bookings:read') && business.grants.booking
  const [memberships, offers, appointmentsPending, preordersPending, siteUrl, platform] = await Promise.all([
    getMemberships(user.id),
    getBookingOffers(db, business.id),
    readsBookings ? countPendingBookings(db, business.id) : 0,
    readsBookings ? countPendingBookings(db, business.id, 'preorder') : 0,
    getSiteUrl(business.slug),
    getPlatformSettings(),
  ])
  const lapse = billingBanner({ state: business.billing.state, lapseAt: business.billing.lapseAt, lockedAt: business.billing.lockedAt }, effectiveLockoutDays(business.billing, platform.lockoutDays), new Date())
  const managesBilling = hasPermission(role, 'billing:manage')
  // Why the countdown runs, for whoever can act on it (only they read the subscriptions); everyone
  // else is told the owner can see why. Read only while a countdown runs, and a failed read only
  // loses the wording, never the dashboard
  const reason = lapse.kind === 'warning' && managesBilling
    ? await loadLapseReason(db, business, platform.billingLivemode).catch((error) => {
        console.error('[billing] lapse reason', error)
        return null
      })
    : null
  const billing = lapse.kind === 'locked' ? { kind: 'locked' as const, plan: managesBilling } : lapse.kind === 'warning' ? { kind: 'warning' as const, daysLeft: lapse.daysLeft, plan: managesBilling, reason } : null
  const allowedPaths = DASHBOARD_NAV.filter((e) => !e.feature || featureAllowed(e.feature, { role, entitlements: business.grants, offers })).map((e) => e.path)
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
      showCredit={!business.grants.removeBadge}
      allowedPaths={allowedPaths}
      pendingBookings={pendingBookings}
      pendingOrders={pendingOrders}
      siteUrl={siteUrl}
      via={via}
      opsUrl={marketingUrl(OPS_HOME)}
      billing={billing}
    >
      {children}
    </DashboardShell>
  )
}
