import { createHash } from 'node:crypto'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { adminClient, userClient } from './local'
import type { Db } from '@/lib/supabase/types'

const mocks = vi.hoisted(() => {
  // A real root domain, so a business's `<slug>.<root>` is a valid hostname for the domains table
  process.env.NEXT_PUBLIC_ROOT_DOMAIN = 'inscrivo.test'
  return { vercel: false, failAdd: false }
})
vi.mock('@/lib/domains/vercel', () => {
  const refused = (status: number) => Object.assign(new Error(`Vercel ${status}`), { status })
  return {
    getVercel: () => (mocks.vercel ? { token: 'test', projectId: 'prj_test', teamId: 'team_test' } : null),
    isRateLimited: () => false,
    addProjectDomain: async (_h: unknown, name: string) => {
      if (mocks.failAdd) throw refused(500)
      return { domain: { name, apexName: name.split('.').slice(-2).join('.'), verified: true }, existed: false }
    },
    findProjectDomain: async () => null,
    getProjectDomain: async (_h: unknown, name: string) => ({ name, apexName: name.split('.').slice(-2).join('.'), verified: true }),
    verifyProjectDomain: async (_h: unknown, name: string) => ({ name, apexName: name.split('.').slice(-2).join('.'), verified: true }),
    getDomainConfig: async () => ({ misconfigured: false, recommendedIPv4: [], recommendedCNAME: [] }),
    removeProjectDomain: async () => {},
    deleteTeamDomain: async () => {},
  }
})
vi.mock('@/lib/cache', async (original) => ({ ...(await original<object>()), expireBusiness: () => {} }))

const { seedBusiness } = await import('@/lib/businesses/seed')

/**
 * seedBusiness against the local stack: the shared body behind the owner's onboarding wizard
 * (createBusiness) and operator onboarding (src/lib/ops/onboard.ts). With an owner, it gets a
 * membership and a staff row offering the first item; without one (how an operator creates a
 * business before an owner exists), it gets no membership, but still a full starter catalog and one
 * provider (a staff row named after the business, linked when the owner accepts their invite).
 */
const admin = adminClient()
let createdId: string | null = null

afterEach(async () => {
  mocks.vercel = false
  mocks.failAdd = false
  if (createdId) await admin.from('businesses').delete().eq('id', createdId)
  createdId = null
})

describe('seedBusiness', () => {
  it('without an owner, an appointment business’s provider offers the first service, and the owner’s invite links it', async () => {
    const business = await seedBusiness(admin, {
      slug: `seed-test-invite-${Date.now()}`, name: 'Seed Invite Nails', vertical: 'beauty', timezone: 'America/Los_Angeles', locale: 'en', presetId: 'warm-blush',
      contactEmail: null, contactPhone: null, createdBy: null, owner: null, firstService: { name: 'Gel manicure', priceCents: 4500, durationMin: 60 },
    })
    createdId = business.id
    const { data: staff } = await admin.from('staff').select('id, member_id').eq('business_id', business.id)
    expect(staff).toHaveLength(1)
    const { data: offered } = await admin.from('staff_services').select('staff_id').eq('business_id', business.id)
    expect(offered).toEqual([{ staff_id: staff![0].id }])

    // The owner accepts their invite: the provider becomes theirs, so they see their own calendar
    const email = `seed-invite-owner-${Date.now()}@example.com`
    const { userId } = await userClient(email)
    const tokenHash = createHash('sha256').update(`seed-${Date.now()}`).digest('hex')
    const { error } = await admin.from('member_invites').insert({ business_id: business.id, email, role: 'owner', token_hash: tokenHash })
    if (error) throw error
    const accepted = await admin.rpc('accept_member_invite', { p_token_hash: tokenHash, p_user_id: userId })
    expect(accepted.data?.[0]?.outcome).toBe('ok')
    const { data: member } = await admin.from('business_members').select('id').eq('business_id', business.id).eq('user_id', userId).single()
    const { data: after } = await admin.from('staff').select('id, member_id').eq('business_id', business.id)
    expect(after).toEqual([{ id: staff![0].id, member_id: member!.id }])

    // A second owner joining later doesn't take the provider from the first
    const secondEmail = `seed-invite-owner2-${Date.now()}@example.com`
    const second = await userClient(secondEmail)
    const secondHash = createHash('sha256').update(`seed2-${Date.now()}`).digest('hex')
    await admin.from('member_invites').insert({ business_id: business.id, email: secondEmail, role: 'owner', token_hash: secondHash })
    await admin.rpc('accept_member_invite', { p_token_hash: secondHash, p_user_id: second.userId })
    const { data: still } = await admin.from('staff').select('member_id').eq('business_id', business.id)
    expect(still).toEqual([{ member_id: member!.id }])
  })

  it('with an owner: membership, staff, and the first item offered by that staff', async () => {
    const { userId } = await userClient(`seed-owner-${Date.now()}@example.com`)
    const business = await seedBusiness(admin, {
      slug: `seed-test-${Date.now()}`,
      name: 'Seed Test Nails',
      vertical: 'beauty',
      timezone: 'America/Los_Angeles',
      locale: 'en',
      presetId: 'warm-blush',
      contactEmail: 'owner@example.com',
      contactPhone: '5550101234',
      createdBy: userId,
      owner: { userId, name: 'Seed Owner' },
      firstService: { name: 'Gel manicure', priceCents: 4500, durationMin: 60 },
    })
    createdId = business.id

    const { data: members } = await admin.from('business_members').select('user_id, role').eq('business_id', business.id)
    expect(members).toEqual([{ user_id: userId, role: 'owner' }])

    const { data: staff } = await admin.from('staff').select('id, name').eq('business_id', business.id)
    expect(staff).toHaveLength(1)
    expect(staff![0].name).toBe('Seed Owner')

    const { data: items } = await admin.from('catalog_items').select('id, name, booking_mode').eq('business_id', business.id)
    expect(items).toHaveLength(1)
    expect(items![0].name).toBe('Gel manicure')

    const { data: services } = await admin.from('staff_services').select('staff_id, item_id').eq('business_id', business.id)
    expect(services).toEqual([{ staff_id: staff![0].id, item_id: items![0].id }])

    const { data: schedules } = await admin.from('schedules').select('weekday', { count: 'exact' }).eq('business_id', business.id)
    expect(schedules!.length).toBeGreaterThan(0)

    const { data: categories } = await admin.from('catalog_categories').select('id').eq('business_id', business.id)
    expect(categories!.length).toBeGreaterThan(0)
  })

  it('without an owner: a full starter catalog and a provider, but no membership yet', async () => {
    const business = await seedBusiness(admin, {
      slug: `seed-test-noowner-${Date.now()}`,
      name: 'Seed Test Bakery',
      vertical: 'food',
      timezone: 'America/Chicago',
      locale: 'en',
      presetId: 'warm-blush',
      contactEmail: null,
      contactPhone: null,
      address: { line1: '1 Main St', line2: null, city: 'Chicago', state: 'IL', postalCode: '60601', country: 'US' },
      createdBy: null,
      owner: null,
      firstService: null,
    })
    createdId = business.id

    const { data: members } = await admin.from('business_members').select('id').eq('business_id', business.id)
    expect(members).toEqual([])
    const { data: staff } = await admin.from('staff').select('id, name, member_id').eq('business_id', business.id)
    expect(staff).toEqual([{ id: expect.any(String), name: 'Seed Test Bakery', member_id: null }])

    const { data: categories } = await admin.from('catalog_categories').select('name').eq('business_id', business.id).order('sort')
    expect(categories!.length).toBeGreaterThan(0)
    const { data: windows } = await admin.from('pickup_windows').select('id').eq('business_id', business.id)
    expect(windows!.length).toBeGreaterThan(0) // food template has pickup windows

    const { data: row } = await admin.from('businesses').select('created_by, address').eq('id', business.id).single()
    expect(row!.created_by).toBeNull()
    expect(row!.address).toMatchObject({ city: 'Chicago', state: 'IL' })
  })

  it('refuses a slug already taken, leaving nothing behind', async () => {
    const { userId } = await userClient(`seed-dup-${Date.now()}@example.com`)
    const slug = `seed-test-dup-${Date.now()}`
    const first = await seedBusiness(admin, {
      slug, name: 'First', vertical: 'services', timezone: 'America/New_York', locale: 'en', presetId: 'warm-blush',
      contactEmail: null, contactPhone: null, createdBy: userId, owner: { userId, name: 'Owner' }, firstService: null,
    })
    createdId = first.id
    await expect(
      seedBusiness(admin, {
        slug, name: 'Second', vertical: 'services', timezone: 'America/New_York', locale: 'en', presetId: 'warm-blush',
        contactEmail: null, contactPhone: null, createdBy: userId, owner: { userId, name: 'Owner' }, firstService: null,
      }),
    ).rejects.toThrow()
    const { count } = await admin.from('businesses').select('id', { count: 'exact', head: true }).eq('slug', slug)
    expect(count).toBe(1)
  })

  const input = (slug: string) => ({
    slug, name: 'Seed Address Nails', vertical: 'beauty' as const, timezone: 'America/Los_Angeles', locale: 'en' as const, presetId: 'warm-blush',
    contactEmail: null, contactPhone: null, createdBy: null, owner: null, firstService: null,
  })

  it('writes the address’s row with the business, and keeps the business when Vercel is down (the tick finishes it)', async () => {
    mocks.vercel = true
    mocks.failAdd = true
    const slug = `seed-addr-${Date.now()}`
    const business = await seedBusiness(admin, input(slug))
    createdId = business.id
    const { data: row } = await admin.from('domains').select('kind, vercel_added_at, next_check_at').eq('hostname', `${slug}.inscrivo.test`).single()
    expect(row).toMatchObject({ kind: 'subdomain', vercel_added_at: null })
    expect(row!.next_check_at).not.toBeNull() // due, so the tick registers it
  })

  it('takes the whole business back when the address’s row can’t be written, instead of reporting a failure for a business that exists', async () => {
    mocks.vercel = true
    const slug = `seed-addr-fail-${Date.now()}`
    // Every table works, except that writing a domain fails (a database hiccup)
    const failing = new Proxy(admin, {
      get: (target, prop, receiver) =>
        prop === 'from'
          ? (table: string) => (table === 'domains' ? { upsert: () => ({ select: async () => ({ data: null, error: { message: 'boom' } }) }) } : target.from(table as never))
          : Reflect.get(target, prop, receiver),
    }) as unknown as Db
    await expect(seedBusiness(failing, input(slug))).rejects.toThrow(/register subdomain/)
    expect((await admin.from('businesses').select('id').eq('slug', slug)).data).toEqual([])
  })
})
