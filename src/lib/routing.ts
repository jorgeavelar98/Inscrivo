import type { HostKind } from './hosts'

/**
 * Internal route prefixes the proxy rewrites to. Visitors never see them: the dashboard lives at
 * app.<root>/calendar (served from /app/calendar) and a tenant at <slug>.<root>/book (served from
 * /s/<slug>/book). Links inside those areas are written without the prefix.
 */
export const APP_PREFIX = '/app'
export const TENANT_PREFIX = '/s'

/**
 * Request header the proxy sets on marketing-host requests to the visible path plus query, so a
 * layout (which can't read the URL) can send a visitor to sign-in and back. The proxy always
 * overwrites it, so a client can't supply its own.
 */
export const REQUEST_PATH_HEADER = 'x-request-path'

/**
 * The [tenant] route segment: a slug for subdomains, the hostname for custom domains. Slugs never
 * contain dots and hostnames always do, so the key alone says which lookup to run.
 */
export function tenantKeyForHost(target: Extract<HostKind, { kind: 'tenant' | 'custom' }>): string {
  return target.kind === 'tenant' ? target.slug : target.hostname
}

export function parseTenantKey(key: string): { slug: string } | { hostname: string } {
  const decoded = decodeURIComponent(key).toLowerCase()
  return decoded.includes('.') ? { hostname: decoded } : { slug: decoded }
}

/** Strips the internal prefix from a pathname, for nav "active" checks. */
export function visiblePath(pathname: string): string {
  if (pathname === APP_PREFIX || pathname.startsWith(`${APP_PREFIX}/`)) return pathname.slice(APP_PREFIX.length) || '/'
  const tenant = pathname.match(/^\/s\/[^/]+(\/.*)?$/)
  if (tenant) return tenant[1] || '/'
  return pathname
}

/**
 * A post-sign-in destination: only same-site relative paths, so a crafted `?next=` can't bounce a
 * visitor to another site. `//x` and `/\x` are rejected because browsers treat them as hosts.
 */
export function safeNextPath(next: unknown): string {
  return typeof next === 'string' && next.startsWith('/') && !next.startsWith('//') && !next.startsWith('/\\') ? next : '/'
}
