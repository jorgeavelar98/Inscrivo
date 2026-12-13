import type { NextRequest } from 'next/server'
import { robotsTxt } from '@/lib/site/sitemap'
import { FILE_CACHE_CONTROL, tenantForFile } from '@/lib/tenant/files'

/** <tenant>/robots.txt (the proxy rewrites it here). Sites that aren't live block crawlers. */
export async function GET(_request: NextRequest, ctx: RouteContext<'/s/[tenant]/robots.txt'>) {
  const tenant = await tenantForFile((await ctx.params).tenant, 'robots.txt')
  if (tenant instanceof Response) return tenant
  return new Response(robotsTxt(tenant.origin, { indexable: tenant.business.status === 'active' }), {
    headers: { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': FILE_CACHE_CONTROL },
  })
}
