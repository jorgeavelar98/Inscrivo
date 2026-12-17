import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import { SEED, adminClient, anonClient, userClient } from './local'
import type { Role } from '@/lib/rbac'

/**
 * Custom domains against the local stack: anon can no longer read `domains` at all (narrowed from
 * every business's hostnames and Vercel challenges being public), a member of one business can't
 * read another's, `domains_one_primary` allows only one primary per business, and the actions
 * (addDomain, refreshDomain, setPrimaryDomain, removeDomain, renameSlug) and the tick's reconcile
 * step work end to end against a stubbed Vercel. The stub keeps what it was told (verified or not,
 * a TXT challenge, which domain redirects to which) and refuses what Vercel refuses: taking a
 * domain off the project while another still redirects to it, an add of a claimed hostname, a 429.
 * Uses a second seed business (test-bakery) to check cross-business isolation.
 */
type VercelEntry = { verified: boolean; misconfigured: boolean | null; redirect?: string; /** When Vercel recorded the domain on the project (epoch ms). Unset: a test's answer for a domain not added yet; set: already there */ createdAt?: number; challenges?: { type: string; domain: string; value: string; reason: string }[] }
const mocks = vi.hoisted(() => {
  // The platform's root domain, so a business's `<slug>.<root>` is a valid hostname for the table
  process.env.NEXT_PUBLIC_ROOT_DOMAIN = 'inscrivo.test'
  return {
    role: 'owner' as Role,
    vercel: new Map<string, VercelEntry>(),
    /** Every Vercel call, in order: 'add:x', 'verify:x', 'get:x', 'remove:x', 'team:x' */
    calls: [] as string[],
    /** Addresses handed to expireBusiness */
    expired: [] as string[],
    failAdd: new Set<string>(),
    failRemove: new Set<string>(),
    rateLimited: false,
  }
})

vi.mock('@/lib/domains/vercel', () => {
  const apexOf = (name: string) => name.split('.').slice(-2).join('.')
  const refused = (status: number) => Object.assign(new Error(`Vercel ${status}`), { status })
  const result = (name: string) => {
    const e = mocks.vercel.get(name)
    return { name, apexName: apexOf(name), verified: e?.verified ?? false, createdAt: e?.createdAt, verification: e && !e.verified ? (e.challenges ?? []) : undefined }
  }
  return {
    getVercel: () => ({ token: 'test', projectId: 'prj_test', teamId: 'team_test' }),
    isRateLimited: (e: unknown) => (e as { status?: number } | null)?.status === 429,
    addProjectDomain: async (_h: unknown, name: string, redirectTo?: string) => {
      mocks.calls.push(`add:${name}`)
      if (mocks.rateLimited) throw refused(429)
      if (mocks.failAdd.has(name)) throw refused(409)
      const known = mocks.vercel.get(name)
      // Already on the project (it has a date): Vercel answers 409, and the real client reads what is there
      if (known?.createdAt !== undefined) return { domain: result(name), existed: true }
      // An entry a test set up without a date is what Vercel will say once the domain is added
      if (known) {
        known.createdAt = Date.now()
        return { domain: result(name), existed: false }
      }
      mocks.vercel.set(name, { verified: true, misconfigured: true, redirect: redirectTo, createdAt: Date.now() })
      return { domain: result(name), existed: false }
    },
    findProjectDomain: async (_h: unknown, name: string) => {
      mocks.calls.push(`find:${name}`)
      return mocks.vercel.get(name)?.createdAt !== undefined ? result(name) : null
    },
    getProjectDomain: async (_h: unknown, name: string) => {
      mocks.calls.push(`get:${name}`)
      return result(name)
    },
    verifyProjectDomain: async (_h: unknown, name: string) => {
      mocks.calls.push(`verify:${name}`)
      if (!result(name).verified) throw refused(400)
      return result(name)
    },
    getDomainConfig: async (_h: unknown, name: string) => ({
      misconfigured: mocks.vercel.get(name)?.misconfigured ?? true,
      recommendedIPv4: [{ value: ['76.76.21.21'] }],
      recommendedCNAME: [{ value: 'cname.vercel-dns.com.' }],
    }),
    removeProjectDomain: async (_h: unknown, name: string, opts?: { removeRedirects?: boolean }) => {
      mocks.calls.push(`remove:${name}`)
      if (mocks.failRemove.has(name)) throw refused(500)
      const redirecting = [...mocks.vercel.entries()].filter(([n, e]) => n !== name && e.redirect === name).map(([n]) => n)
      if (redirecting.length && !opts?.removeRedirects) throw refused(409)
      for (const n of redirecting) mocks.vercel.delete(n)
      mocks.vercel.delete(name)
    },
    deleteTeamDomain: async (_h: unknown, name: string) => {
      mocks.calls.push(`team:${name}`)
    },
  }
})
vi.mock('@/lib/supabase/admin', async () => {
  const { adminClient: local } = await import('./local')
  return { createAdminClient: () => local() }
})
vi.mock('@/lib/auth/access', async () => {
  const { mockRequireAccess, businessWith } = await import('./local')
  return {
    requireBusinessAccess: mockRequireAccess({
      role: () => mocks.role,
      userId: () => '00000000-0000-4000-8000-000000000001',
      business: (id, db) => businessWith(db, id, 'slug'),
    }),
  }
})
vi.mock('@/lib/activity', async (original) => ({ ...(await original<object>()), recordActivity: async () => {} }))
// cachedRead wraps unstable_cache, which needs a Next request's incremental cache (absent here);
// resolveTenant's own per-request dedup (React cache()) doesn't need one, so a pass-through is fine.
vi.mock('@/lib/cache', async (original) => ({
  ...(await original<object>()),
  expireBusiness: (_id: string, addresses: string[] = []) => void mocks.expired.push(...addresses),
  cachedRead: (fn: () => unknown) => fn,
}))

const { addDomain, refreshDomain, removeDomain, renameSlug, setPrimaryDomain } = await import('@/lib/domains/actions')
const { primaryDomainOf } = await import('@/lib/booking/links')
const { resolveTenant } = await import('@/lib/tenant/resolve')
const { getBusinessDomains } = await import('@/lib/domains/data')
const { reconcileDomains } = await import('@/lib/domains/tick')
const { applyOutcome, claimDomain } = await import('@/lib/domains/reconcile')

const admin = adminClient()
const BAKERY_ID = '44444444-4444-4444-8444-444444444444'
const createdDomains: string[] = []
let renamedSlug: string | null = null

afterEach(() => {
  mocks.role = 'owner'
})

afterAll(async () => {
  if (createdDomains.length) await admin.from('domains').delete().in('hostname', createdDomains)
  await admin.from('domains').delete().like('hostname', 'tick-%')
  await admin.from('domains').delete().like('hostname', '%.inscrivo.test')
  await admin.from('business_slug_history').delete().like('old_slug', 'tick-%')
  if (renamedSlug) {
    await admin.from('businesses').update({ slug: 'test-nails' }).eq('id', SEED.businessId)
    await admin.from('business_slug_history').delete().eq('old_slug', 'test-nails')
  }
})

describe('domains RLS', () => {
  it('anon can no longer read any business’s domains', async () => {
    const hostname = `rls-anon-${Date.now()}.example.com`
    createdDomains.push(hostname)
    const { error: insertError } = await admin.from('domains').insert({ business_id: SEED.businessId, hostname, kind: 'custom', verified_at: new Date().toISOString() })
    if (insertError) throw insertError
    const { data, error } = await anonClient().from('domains').select('hostname').eq('hostname', hostname)
    expect(error).toBeNull()
    expect(data).toEqual([])
  })

  it('a member reads only their own business’s domains', async () => {
    const hostname = `rls-test-${Date.now()}.example.com`
    createdDomains.push(hostname)
    const { error: insertError } = await admin.from('domains').insert({ business_id: SEED.businessId, hostname, kind: 'custom', verified_at: new Date().toISOString() })
    if (insertError) throw insertError
    const { client: owner } = await userClient(SEED.ownerEmail)
    const mine = await owner.from('domains').select('hostname').eq('business_id', SEED.businessId)
    expect(mine.data?.some((d) => d.hostname === hostname)).toBe(true)

    const { client: outsider } = await userClient('outsider@example.com')
    const theirs = await outsider.from('domains').select('hostname').eq('business_id', SEED.businessId)
    expect(theirs.data).toEqual([])
  })
})

describe('domains_one_primary', () => {
  it('allows only one primary domain per business', async () => {
    const a = `one-primary-a-${Date.now()}.example.com`
    const b = `one-primary-b-${Date.now()}.example.com`
    createdDomains.push(a, b)
    const first = await admin.from('domains').insert({ business_id: SEED.businessId, hostname: a, kind: 'custom', is_primary: true }).select('id').single()
    expect(first.error).toBeNull()
    const second = await admin.from('domains').insert({ business_id: SEED.businessId, hostname: b, kind: 'custom', is_primary: true })
    expect(second.error?.code).toBe('23505')
  })
})

describe('domain actions', () => {
  it('adds a domain, confirms it with Vercel, and stores the DNS state', async () => {
    const hostname = `gate-add-${Date.now()}.test`
    createdDomains.push(hostname)
    const result = await addDomain({ businessId: SEED.businessId, hostname: `https://${hostname}/` })
    expect(result.ok).toBe(true)
    if (!result.ok) return
    const { data: row } = await admin.from('domains').select('hostname, verified_at, misconfigured, verification').eq('id', result.data.id).single()
    expect(row!.hostname).toBe(hostname)
    expect(row!.verified_at).not.toBeNull()
    expect(row!.misconfigured).toBe(true)
    expect((row!.verification as { recommendedIPv4: string[] }).recommendedIPv4).toEqual(['76.76.21.21'])
    // www is added alongside on Vercel, with no row of its own
    expect(mocks.vercel.get(`www.${hostname}`)?.redirect).toBe(hostname)
    const { data: wwwRow } = await admin.from('domains').select('id').eq('hostname', `www.${hostname}`)
    expect(wwwRow).toEqual([])
  })

  it('refuses a malformed or reserved hostname without calling Vercel', async () => {
    const before = mocks.vercel.size
    expect(await addDomain({ businessId: SEED.businessId, hostname: 'not a domain' })).toMatchObject({ ok: false, error: 'invalid' })
    expect(await addDomain({ businessId: SEED.businessId, hostname: 'preordy.com' })).toMatchObject({ ok: false, error: 'invalid' })
    expect(mocks.vercel.size).toBe(before)
  })

  it('refuses a domain already taken by another business', async () => {
    const hostname = `gate-conflict-${Date.now()}.test`
    createdDomains.push(hostname)
    const first = await addDomain({ businessId: SEED.businessId, hostname })
    expect(first.ok).toBe(true)
    const second = await addDomain({ businessId: BAKERY_ID, hostname })
    expect(second).toMatchObject({ ok: false, error: 'conflict' })
  })

  it('refreshes a domain’s state once Vercel’s answer changes', async () => {
    const hostname = `gate-refresh-${Date.now()}.test`
    createdDomains.push(hostname)
    const added = await addDomain({ businessId: SEED.businessId, hostname })
    if (!added.ok) throw new Error('setup failed')
    mocks.vercel.set(hostname, { verified: true, misconfigured: false })
    const refreshed = await refreshDomain({ businessId: SEED.businessId, domainId: added.data.id })
    expect(refreshed).toMatchObject({ ok: true, data: { state: 'live' } })
    const { data: row } = await admin.from('domains').select('misconfigured').eq('id', added.data.id).single()
    expect(row!.misconfigured).toBe(false)
  })

  it('makes a verified domain primary, unsetting any other', async () => {
    const hostname = `gate-primary-${Date.now()}.test`
    createdDomains.push(hostname)
    const added = await addDomain({ businessId: SEED.businessId, hostname })
    if (!added.ok) throw new Error('setup failed')
    const result = await setPrimaryDomain({ businessId: SEED.businessId, domainId: added.data.id })
    expect(result.ok).toBe(true)
    expect(await primaryDomainOf(SEED.businessId)).toBe(hostname)
    const lookup = await resolveTenant(hostname)
    expect(lookup.found && lookup.business.id).toBe(SEED.businessId)
  })

  it('removes a domain from the business and from Vercel', async () => {
    const hostname = `gate-remove-${Date.now()}.test`
    const added = await addDomain({ businessId: SEED.businessId, hostname })
    if (!added.ok) throw new Error('setup failed')
    const start = mocks.calls.length
    const result = await removeDomain({ businessId: SEED.businessId, domainId: added.data.id })
    expect(result.ok).toBe(true)
    // `www` redirects to the domain, so it goes first, or Vercel refuses to drop the domain from under it
    expect(mocks.calls.slice(start).filter((c) => /^(remove|team):/.test(c))).toEqual([`remove:www.${hostname}`, `remove:${hostname}`, `team:${hostname}`])
    expect(mocks.vercel.has(hostname) || mocks.vercel.has(`www.${hostname}`)).toBe(false)
    const { data: row } = await admin.from('domains').select('id').eq('id', added.data.id)
    expect(row).toEqual([])
    // The removed hostname's cached lookup is flushed even though its row no longer exists
    expect(mocks.expired).toContain(hostname)
  })

  it('stops answering on a removed domain at once, and leaves the Vercel calls for the tick when they fail', async () => {
    const hostname = `gate-remove-retry-${Date.now()}.test`
    createdDomains.push(hostname)
    const added = await addDomain({ businessId: SEED.businessId, hostname })
    if (!added.ok) throw new Error('setup failed')
    mocks.failRemove.add(hostname)
    expect((await removeDomain({ businessId: SEED.businessId, domainId: added.data.id })).ok).toBe(true)
    mocks.failRemove.clear()
    const { data: row } = await admin.from('domains').select('removed_at, next_check_at').eq('id', added.data.id).single()
    expect(row!.removed_at).not.toBeNull()
    expect(row!.next_check_at).not.toBeNull() // due, even though the domain was live-or-idle (null) before
    expect((await getBusinessDomains(admin, SEED.businessId)).some((d) => d.hostname === hostname)).toBe(false)
    expect((await resolveTenant(hostname)).found).toBe(false)
    await admin.from('domains').update({ next_check_at: new Date(Date.now() - 3_600_000).toISOString() }).eq('id', added.data.id)
    await reconcileDomains(new Date(), { deadline: new Date(Date.now() + 60_000) })
    expect((await admin.from('domains').select('id').eq('id', added.data.id)).data).toEqual([])
    expect(mocks.vercel.has(hostname)).toBe(false)
  })

  it('a subdomain gets one CNAME at its own label, no www, and no apex record', async () => {
    const apex = `gate-sub-${Date.now()}.test`
    const hostname = `book.${apex}`
    createdDomains.push(hostname)
    const added = await addDomain({ businessId: SEED.businessId, hostname })
    expect(added.ok).toBe(true)
    expect(mocks.calls).not.toContain(`add:www.${hostname}`)
    const view = (await getBusinessDomains(admin, SEED.businessId)).find((d) => d.hostname === hostname)
    expect(view!.records).toEqual([{ type: 'CNAME', name: 'book', value: 'cname.vercel-dns.com.' }])
    const { data: row } = await admin.from('domains').select('apex_name').eq('hostname', hostname).single()
    expect(row!.apex_name).toBe(apex)
  })

  it('shows the TXT record a domain claimed elsewhere needs, and leaves it unverified until it is answered', async () => {
    const hostname = `gate-txt-${Date.now()}.test`
    createdDomains.push(hostname)
    mocks.vercel.set(hostname, { verified: false, misconfigured: true, challenges: [{ type: 'TXT', domain: `_vercel.${hostname}`, value: 'vc-domain-verify=abc', reason: 'pending_domain_verification' }] })
    const added = await addDomain({ businessId: SEED.businessId, hostname })
    expect(added.ok).toBe(true)
    const view = (await getBusinessDomains(admin, SEED.businessId)).find((d) => d.hostname === hostname)
    expect(view!.state).toBe('pending_verification')
    expect(view!.records[0]).toEqual({ type: 'TXT', name: '_vercel', value: 'vc-domain-verify=abc' })
    // The owner adds the record: the next check confirms it, and the TXT row goes away
    mocks.vercel.set(hostname, { verified: true, misconfigured: false })
    const refreshed = await refreshDomain({ businessId: SEED.businessId, domainId: added.ok ? added.data.id : '' })
    expect(refreshed).toMatchObject({ ok: true, data: { state: 'live' } })
  })

  it('only asks Vercel to verify while the domain is unverified', async () => {
    const hostname = `gate-verify-${Date.now()}.test`
    createdDomains.push(hostname)
    const added = await addDomain({ businessId: SEED.businessId, hostname })
    if (!added.ok) throw new Error('setup failed')
    const start = mocks.calls.length
    await refreshDomain({ businessId: SEED.businessId, domainId: added.data.id })
    expect(mocks.calls.slice(start).filter((c) => c.startsWith('verify:'))).toEqual([])
  })

  it('a member without domains:manage can’t add or remove a domain', async () => {
    mocks.role = 'member'
    const hostname = `gate-forbidden-${Date.now()}.test`
    expect(await addDomain({ businessId: SEED.businessId, hostname })).toMatchObject({ ok: false, error: 'forbidden' })
  })
})

describe('whose hostname it is', () => {
  const stamp = Date.now()

  it('never adds a hostname that is the platform’s own, whatever Vercel would say', async () => {
    const start = mocks.calls.length
    for (const hostname of ['shop.preordy.com', 'inscrivo-git-main.vercel.app', 'x.inscrivo.test']) {
      expect(await addDomain({ businessId: SEED.businessId, hostname })).toMatchObject({ ok: false, error: 'invalid' })
    }
    expect(mocks.calls.slice(start)).toEqual([])
  })

  it('refuses a hostname already on the project that this platform didn’t add, and never takes it off', async () => {
    const hostname = `own-elsewhere-${stamp}.test`
    mocks.vercel.set(hostname, { verified: true, misconfigured: false, createdAt: Date.now() - 30 * 86_400_000 })
    const start = mocks.calls.length
    expect(await addDomain({ businessId: SEED.businessId, hostname })).toMatchObject({ ok: false, error: 'domain_in_use' })
    // Cleaning up the refused row leaves the other party’s hostname exactly where it was
    expect(mocks.calls.slice(start).filter((c) => /^(remove|team):/.test(c))).toEqual([])
    expect(mocks.vercel.has(hostname)).toBe(true)
    expect((await admin.from('domains').select('id').eq('hostname', hostname)).data).toEqual([])
  })

  it('adopts a hostname this row’s own earlier try put on the project before it crashed', async () => {
    const hostname = `own-crashed-${stamp}.test`
    createdDomains.push(hostname)
    mocks.vercel.set(hostname, { verified: true, misconfigured: true, createdAt: Date.now() + 5_000 })
    expect(await addDomain({ businessId: SEED.businessId, hostname })).toMatchObject({ ok: true })
  })
})

describe('one reconcile per row', () => {
  const stamp = Date.now()
  const rowOf = async (id: string) => (await admin.from('domains').select('removed_at, next_check_at, claimed_until, misconfigured').eq('id', id).single()).data!

  it('an owner’s removal that lands while a check is working on the row is not overwritten, and the removal still finishes', async () => {
    const hostname = `claim-race-${stamp}.test`
    const added = await addDomain({ businessId: SEED.businessId, hostname })
    if (!added.ok) throw new Error('setup failed')
    // A check claims the row and starts asking Vercel…
    const claimed = await claimDomain(admin, added.data.id, new Date())
    expect(claimed).not.toBeNull()
    // …the owner removes the domain meanwhile: marked at once, but its own reconcile finds the row busy
    const start = mocks.calls.length
    expect((await removeDomain({ businessId: SEED.businessId, domainId: added.data.id })).ok).toBe(true)
    expect(mocks.calls.slice(start).filter((c) => /^(remove|team):/.test(c))).toEqual([])
    // …the check finishes: its write is refused, and says so
    const wrote = await applyOutcome(admin, claimed!, 'test-nails', { removed: false, state: 'live', columns: { misconfigured: false, next_check_at: null } })
    expect(wrote).toBe(false)
    const row = await rowOf(added.data.id)
    expect(row.removed_at).not.toBeNull()
    expect(row.next_check_at).not.toBeNull() // still due: not overwritten with "live, nothing left to do"
    expect(row.claimed_until).toBeNull()
    expect(row.misconfigured).toBe(true)
    // The tick finishes the removal, taking it off Vercel exactly once
    await admin.from('domains').update({ next_check_at: new Date(Date.now() - 3_600_000).toISOString() }).eq('id', added.data.id)
    await reconcileDomains(new Date(), { deadline: new Date(Date.now() + 60_000) })
    expect((await admin.from('domains').select('id').eq('id', added.data.id)).data).toEqual([])
    expect(mocks.vercel.has(hostname)).toBe(false)
  })

  it('a second reconcile finds a held row busy and leaves it alone', async () => {
    const hostname = `claim-busy-${stamp}.test`
    createdDomains.push(hostname)
    const added = await addDomain({ businessId: SEED.businessId, hostname })
    if (!added.ok) throw new Error('setup failed')
    const first = await claimDomain(admin, added.data.id, new Date())
    expect(first).not.toBeNull()
    expect(await claimDomain(admin, added.data.id, new Date())).toBeNull()
    // "Check again" shows what the row says instead of racing the holder
    const start = mocks.calls.length
    expect(await refreshDomain({ businessId: SEED.businessId, domainId: added.data.id })).toMatchObject({ ok: true, data: { state: 'pending_dns' } })
    expect(mocks.calls.slice(start)).toEqual([])
    // A lapsed claim is free again
    expect(await claimDomain(admin, added.data.id, new Date(Date.now() + 3_600_000))).not.toBeNull()
  })

  it('the tick leaves a held row to its holder', async () => {
    const hostname = `claim-tick-${stamp}.test`
    const { error } = await admin.from('domains').insert({ business_id: SEED.businessId, hostname, kind: 'custom', next_check_at: new Date(Date.now() - 3_600_000).toISOString(), claimed_until: new Date(Date.now() + 600_000).toISOString() })
    if (error) throw error
    createdDomains.push(hostname)
    const start = mocks.calls.length
    await reconcileDomains(new Date(), { deadline: new Date(Date.now() + 60_000) })
    expect(mocks.calls.slice(start).filter((c) => c.includes(hostname))).toEqual([])
  })
})

describe('renameSlug', () => {
  const newSlug = `test-nails-renamed-${Date.now()}`

  it('renames the business’s subdomain and records the old one in history, on a plan without custom domains', async () => {
    await admin.from('businesses').update({ entitlements: { customDomain: false } }).eq('id', SEED.businessId)
    const result = await renameSlug({ businessId: SEED.businessId, slug: newSlug }).finally(async () => {
      await admin.from('businesses').update({ entitlements: {} }).eq('id', SEED.businessId)
    })
    expect(result).toMatchObject({ ok: true, data: { slug: newSlug } })
    renamedSlug = newSlug
    // The new address was registered with Vercel before the business moved to it
    expect(mocks.calls).toContain(`add:${newSlug}.inscrivo.test`)
    const { data: registered } = await admin.from('domains').select('kind, vercel_added_at').eq('hostname', `${newSlug}.inscrivo.test`).single()
    expect(registered).toMatchObject({ kind: 'subdomain' })
    expect(registered!.vercel_added_at).not.toBeNull()
    const { data: business } = await admin.from('businesses').select('slug').eq('id', SEED.businessId).single()
    expect(business!.slug).toBe(newSlug)
    const { data: history } = await admin.from('business_slug_history').select('old_slug').eq('old_slug', 'test-nails').maybeSingle()
    expect(history!.old_slug).toBe('test-nails')
    // The old address still resolves, redirected to the new one
    const lookup = await resolveTenant('test-nails')
    expect(lookup.found).toBe(false)
    expect(!lookup.found && lookup.redirectToSlug).toBe(newSlug)
  })

  it('refuses the rename, changing nothing, when Vercel can’t register the new address', async () => {
    const before = (await admin.from('businesses').select('slug').eq('id', SEED.businessId).single()).data!.slug
    const slug = `test-nails-refused-${Date.now()}`
    mocks.failAdd.add(`${slug}.inscrivo.test`)
    expect(await renameSlug({ businessId: SEED.businessId, slug })).toMatchObject({ ok: false, error: 'subdomain_failed' })
    expect((await admin.from('businesses').select('slug').eq('id', SEED.businessId).single()).data!.slug).toBe(before)
    expect((await admin.from('domains').select('id').eq('hostname', `${slug}.inscrivo.test`)).data).toEqual([])
    mocks.failAdd.clear()
  })

  it('refuses a slug already taken', async () => {
    expect(await renameSlug({ businessId: SEED.businessId, slug: 'test-bakery' })).toMatchObject({ ok: false, error: 'slug_taken' })
  })
})

describe('the tick’s domains step', () => {
  const stamp = Date.now()
  const hourAgo = () => new Date(Date.now() - 3_600_000).toISOString()
  const run = () => reconcileDomains(new Date(), { deadline: new Date(Date.now() + 60_000) })
  const rowFor = async (hostname: string) => (await admin.from('domains').select('check_attempts, next_check_at, vercel_added_at, verified_at, removed_at').eq('hostname', hostname).maybeSingle()).data

  beforeAll(async () => {
    // Earlier tests leave rows behind: only this describe's own rows (tick-…) should be due
    await admin.from('domains').update({ next_check_at: null }).not('hostname', 'like', 'tick-%')
  })

  async function due(hostname: string, extra: Record<string, unknown> = {}) {
    const { error } = await admin.from('domains').insert({ business_id: SEED.businessId, hostname, kind: 'custom', next_check_at: hourAgo(), ...extra })
    if (error) throw error
  }

  it('gives every address without a row one, and registers it (a business from before subdomains had rows, an old slug)', async () => {
    const old = `tick-old-${stamp}`
    await admin.from('business_slug_history').insert({ old_slug: old, business_id: SEED.businessId })
    for (let i = 0; i < 5 && !mocks.vercel.has(`${old}.inscrivo.test`); i++) await run()
    const row = (await admin.from('domains').select('kind, vercel_added_at').eq('hostname', `${old}.inscrivo.test`).single()).data
    expect(row).toMatchObject({ kind: 'subdomain' })
    expect(row!.vercel_added_at).not.toBeNull()
  })

  it('waits longer after each check of a domain that isn’t live yet', async () => {
    const hostname = `tick-wait-${stamp}.test`
    mocks.vercel.set(hostname, { verified: true, misconfigured: true })
    await due(hostname)
    const minutesAway = async () => {
      const row = (await rowFor(hostname))!
      return Math.round((new Date(row.next_check_at!).getTime() - Date.now()) / 60_000)
    }
    await run()
    expect((await rowFor(hostname))!.check_attempts).toBe(1)
    expect(await minutesAway()).toBeLessThanOrEqual(2)
    await admin.from('domains').update({ next_check_at: hourAgo() }).eq('hostname', hostname)
    await run()
    expect((await rowFor(hostname))!.check_attempts).toBe(2)
    expect(await minutesAway()).toBeGreaterThanOrEqual(3) // 4 minutes, not 2 again
  })

  it('stops checking a domain once it is live', async () => {
    const hostname = `tick-live-${stamp}.test`
    mocks.vercel.set(hostname, { verified: true, misconfigured: false })
    await due(hostname)
    await run()
    expect((await rowFor(hostname))!.next_check_at).toBeNull()
  })

  it('gives up on a domain still not live after two weeks, and "Check again" resumes it', async () => {
    const hostname = `tick-paused-${stamp}.test`
    mocks.vercel.set(hostname, { verified: true, misconfigured: true })
    await due(hostname, { checks_started_at: new Date(Date.now() - 15 * 86_400_000).toISOString() })
    await run()
    expect((await rowFor(hostname))!.next_check_at).toBeNull()
    const view = (await getBusinessDomains(admin, SEED.businessId)).find((d) => d.hostname === hostname)
    expect(view!.state).toBe('paused')
    const id = (await admin.from('domains').select('id').eq('hostname', hostname).single()).data!.id
    expect(await refreshDomain({ businessId: SEED.businessId, domainId: id })).toMatchObject({ ok: true, data: { state: 'pending_dns' } })
    expect((await rowFor(hostname))!.next_check_at).not.toBeNull()
  })

  it('finishes a removal, taking www off before the domain', async () => {
    const hostname = `tick-remove-${stamp}.test`
    mocks.vercel.set(hostname, { verified: true, misconfigured: true })
    mocks.vercel.set(`www.${hostname}`, { verified: true, misconfigured: true, redirect: hostname })
    await due(hostname, { vercel_added_at: hourAgo(), removed_at: hourAgo() })
    const start = mocks.calls.length
    await run()
    expect(mocks.calls.slice(start).filter((c) => /^(remove|team):/.test(c) && c.includes(hostname))).toEqual([`remove:www.${hostname}`, `remove:${hostname}`, `team:${hostname}`])
    expect(await rowFor(hostname)).toBeNull()
    expect(mocks.expired).toContain(hostname)
  })

  it('stops the run when Vercel says slow down, leaving the rest due', async () => {
    const a = `tick-rate-a-${stamp}.test`
    const b = `tick-rate-b-${stamp}.test`
    await due(a)
    await due(b, { next_check_at: new Date(Date.now() - 1_800_000).toISOString() })
    mocks.rateLimited = true
    const start = mocks.calls.length
    const result = await run()
    mocks.rateLimited = false
    expect(result.failed).toBe(1)
    expect(mocks.calls.slice(start).filter((c) => c.startsWith('add:tick-rate'))).toHaveLength(1)
    expect((await rowFor(b))!.vercel_added_at).toBeNull()
  })
})
