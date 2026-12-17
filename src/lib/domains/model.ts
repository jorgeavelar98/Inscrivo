/**
 * Pure rules for custom domains: cleaning up what an owner types, the state a domain row and
 * Vercel's latest answer tell together, and the DNS records to show them. No network or database
 * access, so these are unit tested directly; src/lib/domains/vercel.ts and actions.ts are the
 * only callers that touch Vercel or the database.
 *
 * Two shapes of custom domain: a whole domain (`mysalon.com`: it serves, and `www` redirects to
 * it, both added and removed together) and a subdomain of one the owner keeps elsewhere
 * (`book.mysalon.com`: one CNAME, no `www`). Vercel's `apexName` tells them apart: a whole domain
 * is the one whose hostname *is* its apex.
 */
import { backoffAt } from '@/lib/retry'
export type DomainInputProblem = 'invalid' | 'root_domain' | 'platform_domain'

const HOSTNAME_RE = /^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?(\.[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?)+$/

/**
 * Every hostname that is the platform's, not an owner's: passed in like `classifyHost` does
 * (hosts.ts), so this file stays free of env and Next imports (`PLATFORM_HOSTS` in brand.ts).
 */
export interface PlatformHosts {
  /** The platform's own domain: the wildcard already serves every subdomain of it */
  rootDomain: string
  /** Domains that only exist to redirect here (preordy.com) */
  legacyHosts: readonly string[]
  /** The hosting provider's own domains (`vercel.app`): every project is reachable there */
  hostingDomains: readonly string[]
}

const bare = (host: string) => host.toLowerCase().replace(/:\d+$/, '').replace(/^www\./, '')
const isOrUnder = (host: string, domain: string) => host === domain || host.endsWith(`.${domain}`)

/** Which kind of platform hostname this is, or null for a hostname an owner may bring. The one place that decides it. */
export function platformHostKind(hostname: string, hosts: PlatformHosts): 'root_domain' | 'platform_domain' | null {
  const host = bare(hostname)
  if (isOrUnder(host, bare(hosts.rootDomain))) return 'root_domain'
  if (hosts.legacyHosts.some((h) => isOrUnder(host, bare(h))) || hosts.hostingDomains.some((h) => isOrUnder(host, bare(h)))) return 'platform_domain'
  return null
}

/** Whether a hostname (or any subdomain of one) is the platform's: nobody brings it, and a removal never takes it off. */
export function isPlatformHostname(hostname: string, hosts: PlatformHosts): boolean {
  return platformHostKind(hostname, hosts) !== null
}

/**
 * What an owner types ("https://Example.com/", "www.example.com", "EXAMPLE.COM:443") down to the
 * apex hostname the row stores, or the problem with it. Never one of the platform's own hostnames
 * (`platformHostKind`): its root domain, its legacy hosts and their subdomains, the hosting
 * provider's domains.
 */
export function normalizeDomainInput(raw: string, hosts: PlatformHosts): { hostname: string } | { problem: DomainInputProblem } {
  const input = raw
    .trim()
    .toLowerCase()
    .replace(/^[a-z]+:\/\//, '')
    .replace(/\/.*$/, '')
    .replace(/:\d+$/, '')
    .replace(/^www\./, '')
  if (!HOSTNAME_RE.test(input)) return { problem: 'invalid' }
  const problem = platformHostKind(input, hosts)
  return problem ? { problem } : { hostname: input }
}

export type DomainState = 'pending_verification' | 'pending_dns' | 'live' | 'error' | 'paused'

/**
 * `verified`: Vercel confirmed the business owns this domain (a TXT challenge, or already true
 * when the hostname wasn't claimed by anything else). `misconfigured`: DNS/SSL per Vercel's own
 * config check; `null` means it hasn't been checked yet (just added, or the last check failed).
 * Both come from GET /v6/domains/{domain}/config and the add/verify calls — see vercel.ts.
 * `paused`: not live, and the scheduled check gave up waiting (CHECK_WINDOW_DAYS); the owner's
 * "Check again" starts it over.
 */
export function domainState(row: { verified: boolean; misconfigured: boolean | null; paused?: boolean }): DomainState {
  const live = row.verified && row.misconfigured === false
  if (!live && row.paused) return 'paused'
  if (!row.verified) return 'pending_verification'
  if (row.misconfigured === null) return 'error'
  return row.misconfigured ? 'pending_dns' : 'live'
}

// ── When to look again ───────────────────────────────────────────────────────────────────────────

const CHECK_BASE_MIN = 2
const CHECK_MAX_MIN = 6 * 60
/** A domain still not live this long after it was added (or last checked by hand) is left alone */
export const CHECK_WINDOW_DAYS = 14

/**
 * When the tick should next look at a domain, or null for "never, unless someone asks": it is live
 * (nothing left to wait for), or it has been waiting past CHECK_WINDOW_DAYS for DNS that never came
 * (the owner's "Check again" resets `startedAt`). A row being removed is never given up on.
 * `attempts` counts the checks since `startedAt`, including this one, so the wait grows 2, 4, 8 …
 * minutes up to 6 hours instead of every domain being polled at the full rate forever.
 */
export function nextCheckAt(o: { live: boolean; removing?: boolean; attempts: number; startedAt: Date; now: Date }): Date | null {
  if (!o.removing) {
    if (o.live) return null
    if (o.now.getTime() - o.startedAt.getTime() > CHECK_WINDOW_DAYS * 86_400_000) return null
  }
  return backoffAt({ attempts: o.attempts, now: o.now, baseMin: CHECK_BASE_MIN, maxMin: CHECK_MAX_MIN })
}

// ── Taking a domain off Vercel ───────────────────────────────────────────────────────────────────

/** Whether the hostname is a whole domain (its own apex), as opposed to a subdomain of one. Unknown counts as whole: that's how every row started. */
export function isWholeDomain(hostname: string, apexName: string | null): boolean {
  return apexName === null || apexName === hostname
}

export type RemovalStep = { op: 'project'; name: string; removeRedirects?: boolean } | { op: 'team'; name: string }

/**
 * The Vercel calls that take a domain away, in the order they must run. A domain that redirects to
 * another can't be dropped from under it, so the `www` form goes first (`removeRedirects` takes
 * every domain redirecting to this one with it; the explicit `www` step is the same thing when
 * that is refused), then the domain itself, and last the team's own record of a whole domain, so
 * the hostname can be added again later. That last step only for a domain this platform added
 * (`addedByUs`: a hostname Vercel refused to add may be one the team uses for something else), and
 * never for a platform hostname (`isPlatformHostname`) or an apex another row still uses.
 */
export function removalSteps(o: { hostname: string; apexName: string | null; kind: 'custom' | 'subdomain'; addedByUs: boolean; apexInUse: boolean; hosts: PlatformHosts }): RemovalStep[] {
  const whole = isWholeDomain(o.hostname, o.apexName)
  const steps: RemovalStep[] = []
  if (whole && o.kind === 'custom') steps.push({ op: 'project', name: `www.${o.hostname}` })
  steps.push({ op: 'project', name: o.hostname, removeRedirects: true })
  if (o.kind === 'custom' && whole && o.addedByUs && !o.apexInUse && !isPlatformHostname(o.hostname, o.hosts)) steps.push({ op: 'team', name: o.hostname })
  return steps
}

// ── Whose is a hostname already on the project ───────────────────────────────────────────────────

/** Vercel's clock and ours differ a little: a domain it recorded this close before our row still counts as added by it. */
export const OWNERSHIP_SKEW_MS = 60_000

/**
 * Whether a hostname found on the Vercel project (an add answered 409, or a removal of a row that
 * never recorded its add) is this row's own doing, so adopting or removing it is safe. A
 * `subdomain` row is the platform's own address, always ours. A `custom` row is the owner's
 * claim: the hostname is ours only if Vercel recorded it *after* the row existed (an earlier try
 * of this row added it, and crashed before saying so). One recorded before, or with no date, was
 * put there by someone else (a hostname the team uses, a hand-added domain): refuse it, and never
 * take it off.
 */
export function ownsProjectDomain(o: { kind: 'custom' | 'subdomain'; rowCreatedAt: Date; projectDomainCreatedAt: number | null }): boolean {
  if (o.kind === 'subdomain') return true
  return o.projectDomainCreatedAt !== null && o.projectDomainCreatedAt >= o.rowCreatedAt.getTime() - OWNERSHIP_SKEW_MS
}

// ── What Vercel told us, and the DNS to show ─────────────────────────────────────────────────────

// `type` aliases (not interfaces): the stored jsonb must be assignable to the database's Json
export type DomainChallenge = {
  type: string
  domain: string
  value: string
}

/** What `domains.verification` holds: the last answer from Vercel, in the parts the dashboard shows. */
export type DomainVerification = {
  recommendedIPv4: string[]
  recommendedCNAME: string | null
  /** Ownership challenges (TXT records) while Vercel doesn't yet know the owner controls the domain */
  challenges: DomainChallenge[]
}

/** Reads the stored jsonb back, tolerating rows written before a field existed. */
export function parseVerification(value: unknown): DomainVerification {
  const v = (value && typeof value === 'object' ? value : {}) as Record<string, unknown>
  const challenges = Array.isArray(v.challenges) ? v.challenges : []
  return {
    recommendedIPv4: Array.isArray(v.recommendedIPv4) ? v.recommendedIPv4.filter((x): x is string => typeof x === 'string') : [],
    recommendedCNAME: typeof v.recommendedCNAME === 'string' ? v.recommendedCNAME : null,
    challenges: challenges.filter((c): c is DomainChallenge => !!c && typeof c.type === 'string' && typeof c.domain === 'string' && typeof c.value === 'string'),
  }
}

export interface DnsRecord {
  type: 'A' | 'CNAME' | 'TXT'
  /** Relative to the zone the owner edits: '@' for the apex, otherwise the label ('www', 'book', '_vercel') */
  name: string
  value: string
}

function relativeTo(zone: string, name: string): string {
  if (name === zone) return '@'
  return name.endsWith(`.${zone}`) ? name.slice(0, -zone.length - 1) : name
}

/**
 * The records an owner adds where they manage DNS, names relative to that zone (the apex). Values
 * always come from Vercel's own answer — addresses differ per project, so nothing here is a fixed
 * IP or hostname. A whole domain gets an A record at the apex and a CNAME at `www` (which 308s to
 * the apex once live); a subdomain gets one CNAME at its own label, and nothing at `@`, which would
 * point the owner's main site at Vercel. A TXT row comes first while Vercel still wants proof of
 * ownership.
 */
export function dnsRecords(o: { hostname: string; apexName: string | null; verification: DomainVerification }): DnsRecord[] {
  const zone = o.apexName ?? o.hostname
  const records: DnsRecord[] = o.verification.challenges
    .filter((c) => c.type.toUpperCase() === 'TXT')
    .map((c) => ({ type: 'TXT', name: relativeTo(zone, c.domain), value: c.value }))
  const { recommendedIPv4, recommendedCNAME } = o.verification
  if (isWholeDomain(o.hostname, o.apexName)) {
    if (recommendedIPv4[0]) records.push({ type: 'A', name: '@', value: recommendedIPv4[0] })
    if (recommendedCNAME) records.push({ type: 'CNAME', name: 'www', value: recommendedCNAME })
  } else if (recommendedCNAME) {
    records.push({ type: 'CNAME', name: relativeTo(zone, o.hostname), value: recommendedCNAME })
  }
  return records
}
