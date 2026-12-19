import { NextResponse, type NextRequest } from 'next/server'
import { PLATFORM, appUrl, marketingUrl, tenantUrl } from '@/lib/brand'
import { classifyHost } from '@/lib/hosts'
import { refreshSession } from '@/lib/supabase/proxy'
import { APP_PREFIX, REQUEST_PATH_HEADER, TENANT_PREFIX, tenantKeyForHost } from '@/lib/routing'

/**
 * Host routing. One deployment serves every host:
 *
 *   inscrivo.com, www            -> marketing pages and /ops (as written)
 *   app.inscrivo.com/<path>      -> /app/<path>            (owner dashboard)
 *   <slug>.inscrivo.com/<path>   -> /s/<slug>/<path>       (tenant site + booking)
 *   custom.domain/<path>         -> /s/<custom.domain>/<path>
 *   preordy.com/*                -> "Preordy is now Inscrivo" (/preordy); /b/<slug> 301s to the tenant site
 *
 * /api and /auth are never rewritten: route handlers read the Host header themselves.
 * Unknown tenants and old slugs are handled in the tenant layout, which can reach the database.
 */
/** The page every legacy (preordy.com) path shows */
const LEGACY_PAGE = '/preordy'

export async function proxy(request: NextRequest) {
  const host = request.headers.get('host') ?? ''
  const { pathname, search } = request.nextUrl
  const target = classifyHost(host, PLATFORM.rootDomain, PLATFORM.legacyHosts)

  if (target.kind === 'legacy') {
    // An old storefront link goes to the business's site; everything else shows that Preordy moved
    const preordyStorefront = pathname.match(/^\/b\/([a-z0-9-]+)/)
    if (preordyStorefront) return NextResponse.redirect(tenantUrl(preordyStorefront[1]), 301)
    return NextResponse.rewrite(new URL(LEGACY_PAGE, request.url))
  }

  const passThrough = pathname.startsWith('/api/') || pathname.startsWith('/auth/')

  if (target.kind === 'marketing') {
    // The internal prefixes are only reachable through a rewrite
    if (pathname === APP_PREFIX || pathname.startsWith(`${APP_PREFIX}/`)) {
      return NextResponse.redirect(appUrl(pathname.slice(APP_PREFIX.length) || '/'))
    }
    if (pathname.startsWith(`${TENANT_PREFIX}/`)) return NextResponse.redirect(marketingUrl('/'))
    if (pathname === '/operator' || pathname.startsWith('/operator/')) {
      return NextResponse.redirect(new URL(pathname.replace(/^\/operator/, '/ops') + search, request.url), 308)
    }
    // Built inside the callback so a refreshed session cookie is in the copied headers
    return refreshSession(request, () => {
      const headers = new Headers(request.headers)
      headers.set(REQUEST_PATH_HEADER, pathname + search)
      return NextResponse.next({ request: { headers } })
    })
  }

  if (passThrough) return refreshSession(request, () => NextResponse.next({ request }))

  const prefix = target.kind === 'app' ? APP_PREFIX : `${TENANT_PREFIX}/${tenantKeyForHost(target)}`
  const rewritten = new URL(`${prefix}${pathname === '/' ? '' : pathname}${search}`, request.url)
  // Tenant pages never read the visitor's session, so they skip the auth check
  if (target.kind !== 'app') return NextResponse.rewrite(rewritten, { request })
  return refreshSession(request, () => NextResponse.rewrite(rewritten, { request }))
}

export const config = {
  matcher: [
    // Everything except Next internals and files with an extension (images, fonts, robots.txt)
    '/((?!_next/static|_next/image|favicon.ico|.*\\.[a-zA-Z0-9]{2,5}$).*)',
    // ...but tenants have their own robots and sitemap
    '/robots.txt',
    '/sitemap.xml',
  ],
}
