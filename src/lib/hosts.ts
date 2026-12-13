/**
 * Pure host classification, shared by the proxy and server code. Kept free of Next imports so it
 * can be unit tested.
 */

/** Subdomains a business can never claim. */
export const RESERVED_SLUGS = new Set([
  'www', 'app', 'api', 'ops', 'admin', 'mail', 'help', 'docs', 'status', 'blog',
  'support', 'static', 'assets', 'cdn', 'email', 'auth', 'login', 'dashboard', 'billing',
  // Dashboard routes share the /[biz] segment with business slugs
  'onboarding', 'invite', 'account', 'book', 's',
])

export type HostKind =
  | { kind: 'marketing' }
  | { kind: 'app' }
  | { kind: 'tenant'; slug: string }
  | { kind: 'custom'; hostname: string }
  | { kind: 'legacy' }

/** Lowercases and drops a trailing dot. Ports are kept: they are part of local root domains. */
export function normalizeHost(host: string): string {
  return host.trim().toLowerCase().replace(/\.$/, '')
}

export function classifyHost(rawHost: string, rootDomain: string, legacyHosts: readonly string[] = []): HostKind {
  const host = normalizeHost(rawHost)
  const root = normalizeHost(rootDomain)

  if (legacyHosts.includes(host.replace(/:\d+$/, ''))) return { kind: 'legacy' }
  if (host === root || host === `www.${root}`) return { kind: 'marketing' }
  // 127.0.0.1 and bare localhost (any port) are the marketing site in development
  if (/^(localhost|127\.0\.0\.1)(:\d+)?$/.test(host)) return { kind: 'marketing' }

  if (host.endsWith(`.${root}`)) {
    const sub = host.slice(0, -(root.length + 1))
    if (sub === 'app') return { kind: 'app' }
    if (!sub.includes('.') && isValidSlug(sub) && !RESERVED_SLUGS.has(sub)) return { kind: 'tenant', slug: sub }
    return { kind: 'marketing' }
  }

  // Vercel preview deployments serve the marketing site
  if (host.endsWith('.vercel.app')) return { kind: 'marketing' }

  return { kind: 'custom', hostname: host.replace(/:\d+$/, '') }
}

const SLUG_RE = /^[a-z0-9](?:[a-z0-9-]{0,46}[a-z0-9])?$/

export function isValidSlug(slug: string): boolean {
  return SLUG_RE.test(slug)
}

/** Turns a business name into a slug candidate: "Test Nails & Spa" -> "test-nails-spa". */
export function slugify(input: string, maxLength = 48): string {
  return input
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/&/g, ' and ')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, maxLength)
    .replace(/-+$/g, '')
}

export function slugProblem(slug: string): 'invalid' | 'reserved' | null {
  if (!isValidSlug(slug)) return 'invalid'
  if (RESERVED_SLUGS.has(slug)) return 'reserved'
  return null
}
