import { getBusinessContext, getMemberships } from '@/lib/auth/access'
import { DASHBOARD_NAV } from '@/components/dashboard/nav'
import { DashboardShell } from '@/components/dashboard/DashboardShell'
import { tenantUrl } from '@/lib/brand'
import { hasPermission } from '@/lib/rbac'

/**
 * Frame for one business's dashboard. Access is checked here for drawing the shell, and again
 * by every page (getBusinessContext is cached per request) and server action.
 */
export default async function BusinessLayout({ children, params }: LayoutProps<'/app/[biz]'>) {
  const { biz } = await params
  const { user, business, role } = await getBusinessContext(biz)
  const memberships = await getMemberships(user.id)
  const allowedPaths = DASHBOARD_NAV.filter(
    (e) => (!e.permission || hasPermission(role, e.permission)) && (!e.entitlement || business.entitlements[e.entitlement]),
  ).map((e) => e.path)

  return (
    <DashboardShell
      business={{ slug: business.slug, name: business.name }}
      vertical={business.vertical}
      businesses={memberships.map((mb) => ({ slug: mb.slug, name: mb.name }))}
      allowedPaths={allowedPaths}
      siteUrl={tenantUrl(business.slug)}
    >
      {children}
    </DashboardShell>
  )
}
