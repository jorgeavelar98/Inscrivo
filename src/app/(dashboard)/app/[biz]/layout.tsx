import { getBusinessContext, getMemberships } from '@/lib/auth/access'
import { DASHBOARD_NAV } from '@/components/dashboard/nav'
import { DashboardShell } from '@/components/dashboard/DashboardShell'
import { marketingUrl, tenantUrl } from '@/lib/brand'
import { OPS_HOME } from '@/lib/operator-access'
import { hasPermission } from '@/lib/rbac'

/**
 * Frame for one business's dashboard. Access is checked here for drawing the shell, and again
 * by every page (getBusinessContext is cached per request) and server action.
 */
export default async function BusinessLayout({ children, params }: LayoutProps<'/app/[biz]'>) {
  const { biz } = await params
  const { user, business, role, via } = await getBusinessContext(biz)
  const memberships = await getMemberships(user.id)
  const allowedPaths = DASHBOARD_NAV.filter(
    (e) => (!e.permission || hasPermission(role, e.permission)) && (!e.entitlement || business.entitlements[e.entitlement]),
  ).map((e) => e.path)
  const businesses = memberships.map((mb) => ({ slug: mb.slug, name: mb.name }))
  // An operator in support mode isn't a member, so the current business joins their list
  if (!businesses.some((b) => b.slug === business.slug)) businesses.unshift({ slug: business.slug, name: business.name })

  return (
    <DashboardShell
      business={{ slug: business.slug, name: business.name }}
      vertical={business.vertical}
      businesses={businesses}
      allowedPaths={allowedPaths}
      siteUrl={tenantUrl(business.slug)}
      via={via}
      opsUrl={marketingUrl(OPS_HOME)}
    >
      {children}
    </DashboardShell>
  )
}
