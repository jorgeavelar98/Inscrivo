import { describe, expect, it } from 'vitest'
import { CHECK_WINDOW_DAYS, OWNERSHIP_SKEW_MS, dnsRecords, domainState, isPlatformHostname, nextCheckAt, normalizeDomainInput, ownsProjectDomain, parseVerification, removalSteps, type PlatformHosts } from './model'

const HOSTS: PlatformHosts = { rootDomain: 'inscrivo.com', legacyHosts: ['preordy.com', 'www.preordy.com'], hostingDomains: ['vercel.app'] }

describe('normalizeDomainInput', () => {
  const normalize = (raw: string) => normalizeDomainInput(raw, HOSTS)

  it('strips scheme, path, port and a leading www, and lowercases', () => {
    expect(normalize('https://Example.com/pricing')).toEqual({ hostname: 'example.com' })
    expect(normalize('www.example.com')).toEqual({ hostname: 'example.com' })
    expect(normalize('EXAMPLE.COM:443')).toEqual({ hostname: 'example.com' })
    expect(normalize('  example.com  ')).toEqual({ hostname: 'example.com' })
  })

  it('accepts a subdomain of someone else’s domain', () => {
    expect(normalize('booking.example.com')).toEqual({ hostname: 'booking.example.com' })
  })

  it('refuses anything that isn’t a plausible hostname', () => {
    for (const bad of ['', 'not a domain', 'example', '-example.com', 'example-.com', 'exa..mple.com', 'http://']) {
      expect(normalize(bad)).toEqual({ problem: 'invalid' })
    }
  })

  it('refuses the platform’s own root domain and its subdomains', () => {
    expect(normalize('inscrivo.com')).toEqual({ problem: 'root_domain' })
    expect(normalize('www.inscrivo.com')).toEqual({ problem: 'root_domain' })
    expect(normalize('test-nails.inscrivo.com')).toEqual({ problem: 'root_domain' })
  })

  it('refuses the legacy preordy hosts and anything under them', () => {
    expect(normalize('preordy.com')).toEqual({ problem: 'platform_domain' })
    expect(normalize('www.preordy.com')).toEqual({ problem: 'platform_domain' })
    expect(normalize('shop.preordy.com')).toEqual({ problem: 'platform_domain' })
  })

  it('refuses the hosting provider’s own domains', () => {
    expect(normalize('vercel.app')).toEqual({ problem: 'platform_domain' })
    expect(normalize('inscrivo-git-main.vercel.app')).toEqual({ problem: 'platform_domain' })
  })

  it('does not mistake a lookalike for a platform hostname', () => {
    expect(normalize('notinscrivo.com')).toEqual({ hostname: 'notinscrivo.com' })
    expect(normalize('mypreordy.com')).toEqual({ hostname: 'mypreordy.com' })
    expect(normalize('vercel.app.example.com')).toEqual({ hostname: 'vercel.app.example.com' })
  })
})

describe('isPlatformHostname', () => {
  it('is true for the root, the legacy hosts, the hosting domains and everything under them', () => {
    for (const host of ['inscrivo.com', 'a.inscrivo.com', 'preordy.com', 'www.preordy.com', 'x.preordy.com', 'x.vercel.app', 'WWW.Inscrivo.com:443']) {
      expect(isPlatformHostname(host, HOSTS)).toBe(true)
    }
  })

  it('is false for an owner’s domain', () => {
    for (const host of ['example.com', 'book.example.com', 'inscrivo.com.example.com', 'notinscrivo.com']) {
      expect(isPlatformHostname(host, HOSTS)).toBe(false)
    }
  })

  it('takes the root with a port, as in development', () => {
    const local: PlatformHosts = { ...HOSTS, rootDomain: 'localhost:3000' }
    expect(isPlatformHostname('test-nails.localhost', local)).toBe(true)
    expect(isPlatformHostname('example.com', local)).toBe(false)
  })
})

describe('ownsProjectDomain', () => {
  const rowCreatedAt = new Date('2026-12-16T12:00:00Z')
  const at = (offsetMs: number) => rowCreatedAt.getTime() + offsetMs

  it('treats the platform’s own subdomain rows as always ours', () => {
    expect(ownsProjectDomain({ kind: 'subdomain', rowCreatedAt, projectDomainCreatedAt: at(-86_400_000) })).toBe(true)
    expect(ownsProjectDomain({ kind: 'subdomain', rowCreatedAt, projectDomainCreatedAt: null })).toBe(true)
  })

  it('treats a custom hostname recorded after the row as this row’s own earlier add', () => {
    expect(ownsProjectDomain({ kind: 'custom', rowCreatedAt, projectDomainCreatedAt: at(2_000) })).toBe(true)
    expect(ownsProjectDomain({ kind: 'custom', rowCreatedAt, projectDomainCreatedAt: at(-OWNERSHIP_SKEW_MS + 1) })).toBe(true)
  })

  it('refuses a custom hostname that was on the project before the row, or has no date', () => {
    expect(ownsProjectDomain({ kind: 'custom', rowCreatedAt, projectDomainCreatedAt: at(-OWNERSHIP_SKEW_MS - 1) })).toBe(false)
    expect(ownsProjectDomain({ kind: 'custom', rowCreatedAt, projectDomainCreatedAt: at(-86_400_000) })).toBe(false)
    expect(ownsProjectDomain({ kind: 'custom', rowCreatedAt, projectDomainCreatedAt: null })).toBe(false)
  })
})

describe('domainState', () => {
  it('is pending_verification until Vercel confirms ownership, whatever misconfigured says', () => {
    expect(domainState({ verified: false, misconfigured: null })).toBe('pending_verification')
    expect(domainState({ verified: false, misconfigured: true })).toBe('pending_verification')
    expect(domainState({ verified: false, misconfigured: false })).toBe('pending_verification')
  })

  it('is error once verified but not yet checked for DNS/SSL', () => {
    expect(domainState({ verified: true, misconfigured: null })).toBe('error')
  })

  it('is pending_dns once verified but DNS/SSL isn’t right yet', () => {
    expect(domainState({ verified: true, misconfigured: true })).toBe('pending_dns')
  })

  it('is live once verified and DNS/SSL check out', () => {
    expect(domainState({ verified: true, misconfigured: false })).toBe('live')
  })
})

describe('domainState: paused', () => {
  it('is paused when not live and the scheduled check gave up', () => {
    expect(domainState({ verified: false, misconfigured: null, paused: true })).toBe('paused')
    expect(domainState({ verified: true, misconfigured: true, paused: true })).toBe('paused')
  })

  it('is never paused once live', () => {
    expect(domainState({ verified: true, misconfigured: false, paused: true })).toBe('live')
  })
})

describe('dnsRecords', () => {
  const v = (over: Partial<ReturnType<typeof parseVerification>> = {}) => ({ recommendedIPv4: ['76.76.21.21'], recommendedCNAME: 'd1d4fc829fe7bc7c.vercel-dns-017.com.', challenges: [], ...over })

  it('gives a whole domain an A record at the apex and a CNAME at www, from Vercel’s own answer', () => {
    expect(dnsRecords({ hostname: 'example.com', apexName: 'example.com', verification: v() })).toEqual([
      { type: 'A', name: '@', value: '76.76.21.21' },
      { type: 'CNAME', name: 'www', value: 'd1d4fc829fe7bc7c.vercel-dns-017.com.' },
    ])
  })

  it('gives a subdomain one CNAME at its own label and nothing at the apex', () => {
    expect(dnsRecords({ hostname: 'book.example.com', apexName: 'example.com', verification: v() })).toEqual([
      { type: 'CNAME', name: 'book', value: 'd1d4fc829fe7bc7c.vercel-dns-017.com.' },
    ])
    expect(dnsRecords({ hostname: 'a.b.example.co.uk', apexName: 'example.co.uk', verification: v() })[0]).toMatchObject({ name: 'a.b' })
  })

  it('shows the ownership TXT record first, relative to the zone', () => {
    const challenges = [{ type: 'TXT', domain: '_vercel.example.com', value: 'vc-domain-verify=example.com,abc' }]
    expect(dnsRecords({ hostname: 'example.com', apexName: 'example.com', verification: v({ challenges }) })[0]).toEqual({ type: 'TXT', name: '_vercel', value: 'vc-domain-verify=example.com,abc' })
    expect(dnsRecords({ hostname: 'book.example.com', apexName: 'example.com', verification: v({ challenges }) })[0]).toMatchObject({ type: 'TXT', name: '_vercel' })
  })

  it('never hard-codes a value: nothing is returned without one from Vercel', () => {
    expect(dnsRecords({ hostname: 'example.com', apexName: 'example.com', verification: v({ recommendedIPv4: [], recommendedCNAME: null }) })).toEqual([])
    expect(dnsRecords({ hostname: 'example.com', apexName: null, verification: v({ recommendedCNAME: null }) })).toEqual([{ type: 'A', name: '@', value: '76.76.21.21' }])
  })
})

describe('parseVerification', () => {
  it('reads a row written before challenges existed', () => {
    expect(parseVerification({ recommendedIPv4: ['1.2.3.4'], recommendedCNAME: 'x.' })).toEqual({ recommendedIPv4: ['1.2.3.4'], recommendedCNAME: 'x.', challenges: [] })
    expect(parseVerification(null)).toEqual({ recommendedIPv4: [], recommendedCNAME: null, challenges: [] })
    expect(parseVerification({ challenges: [{ type: 'TXT' }, { type: 'TXT', domain: 'd', value: 'v' }] }).challenges).toEqual([{ type: 'TXT', domain: 'd', value: 'v' }])
  })
})

describe('nextCheckAt', () => {
  const startedAt = new Date('2026-12-01T00:00:00Z')
  const now = new Date('2026-12-02T00:00:00Z')
  const minutes = (attempts: number, extra: Partial<Parameters<typeof nextCheckAt>[0]> = {}) => {
    const at = nextCheckAt({ live: false, attempts, startedAt, now, ...extra })
    return at && (at.getTime() - now.getTime()) / 60_000
  }

  it('waits longer after each check, up to 6 hours', () => {
    expect([1, 2, 3, 4].map((n) => minutes(n))).toEqual([2, 4, 8, 16])
    expect(minutes(30)).toBe(360)
  })

  it('stops once the domain is live', () => {
    expect(minutes(1, { live: true })).toBeNull()
  })

  it('gives up on a domain that is still not live after the window, and "Check again" (a new startedAt) resumes it', () => {
    const late = new Date(startedAt.getTime() + (CHECK_WINDOW_DAYS + 1) * 86_400_000)
    expect(nextCheckAt({ live: false, attempts: 5, startedAt, now: late })).toBeNull()
    expect(nextCheckAt({ live: false, attempts: 1, startedAt: late, now: late })).not.toBeNull()
  })

  it('never gives up on a removal', () => {
    const late = new Date(startedAt.getTime() + 60 * 86_400_000)
    expect(nextCheckAt({ live: false, removing: true, attempts: 40, startedAt, now: late })).not.toBeNull()
  })
})

describe('removalSteps', () => {
  const base = { addedByUs: true, apexInUse: false, hosts: HOSTS, kind: 'custom' as const }

  it('takes www off first, then the domain, then the team’s record of a whole domain', () => {
    expect(removalSteps({ ...base, hostname: 'example.com', apexName: 'example.com' })).toEqual([
      { op: 'project', name: 'www.example.com' },
      { op: 'project', name: 'example.com', removeRedirects: true },
      { op: 'team', name: 'example.com' },
    ])
  })

  it('leaves the team’s record alone for a subdomain, and while another row uses the apex', () => {
    expect(removalSteps({ ...base, hostname: 'book.example.com', apexName: 'example.com' })).toEqual([{ op: 'project', name: 'book.example.com', removeRedirects: true }])
    expect(removalSteps({ ...base, apexInUse: true, hostname: 'example.com', apexName: 'example.com' }).some((s) => s.op === 'team')).toBe(false)
  })

  it('leaves the team’s record alone for a hostname this platform never managed to add', () => {
    expect(removalSteps({ ...base, addedByUs: false, hostname: 'example.com', apexName: 'example.com' }).some((s) => s.op === 'team')).toBe(false)
  })

  it('never deletes the platform’s own domain, or a platform subdomain, from the team', () => {
    for (const hostname of ['inscrivo.com', 'test-nails.inscrivo.com']) {
      expect(removalSteps({ ...base, hostname, apexName: hostname }).some((s) => s.op === 'team')).toBe(false)
    }
    for (const hostname of ['preordy.com', 'shop.preordy.com', 'x.vercel.app']) {
      expect(removalSteps({ ...base, hostname, apexName: hostname }).some((s) => s.op === 'team')).toBe(false)
    }
    expect(removalSteps({ ...base, kind: 'subdomain', hostname: 'test-nails.inscrivo.com', apexName: 'inscrivo.com' })).toEqual([{ op: 'project', name: 'test-nails.inscrivo.com', removeRedirects: true }])
  })
})
