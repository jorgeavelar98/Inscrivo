/**
 * The platform's own brand: name, domains and email sender. Nothing else in the codebase should
 * hardcode "Inscrivo" or "inscrivo.com"; read it from here so a rename is a one-file change.
 *
 * The root domain comes from NEXT_PUBLIC_ROOT_DOMAIN: `inscrivo.com` in production,
 * `localhost:3000` in development (Chrome resolves `*.localhost`, so tenants work locally as
 * `<slug>.localhost:3000` and the dashboard as `app.localhost:3000`).
 */

const rootDomain = (process.env.NEXT_PUBLIC_ROOT_DOMAIN ?? 'localhost:3000').toLowerCase()
const isLocal = rootDomain.startsWith('localhost') || rootDomain.endsWith('.localhost') || rootDomain.includes('127.0.0.1')
const protocol = isLocal ? 'http' : 'https'

export const PLATFORM = {
  name: 'Inscrivo',
  rootDomain,
  protocol,
  /** Owner dashboard */
  appHost: `app.${rootDomain}`,
  /** Domains that only exist to redirect here */
  legacyHosts: ['preordy.com', 'www.preordy.com'],
  /** The hosting provider's own domains (every project is reachable there): never an owner's to bring */
  hostingDomains: ['vercel.app'],
  email: {
    from: process.env.EMAIL_FROM ?? 'Inscrivo <bookings@inscrivo.com>',
    support: process.env.SUPPORT_EMAIL ?? 'hello@inscrivo.com',
  },
  /** Shown on free-tier tenant sites (removable with the removeBadge entitlement) */
  badge: { label: 'Powered by Inscrivo' },
} as const

/** What `isPlatformHostname` (src/lib/domains/model.ts) asks about: every hostname that is the platform's, not an owner's. */
export const PLATFORM_HOSTS = { rootDomain: PLATFORM.rootDomain, legacyHosts: PLATFORM.legacyHosts, hostingDomains: PLATFORM.hostingDomains }

export function marketingUrl(path = '/'): string {
  return `${protocol}://${rootDomain}${path}`
}

export function appUrl(path = '/'): string {
  return `${protocol}://${PLATFORM.appHost}${path}`
}

export function tenantHost(slug: string): string {
  return `${slug}.${rootDomain}`
}

/** A business's public address: its primary custom domain if it has one, else its subdomain. */
export function tenantUrl(slug: string, path = '/', customDomain?: string | null): string {
  if (customDomain) return `https://${customDomain}${path}`
  return `${protocol}://${tenantHost(slug)}${path}`
}
