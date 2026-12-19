import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { SEED, adminClient } from './local'
import type { Json } from '@/lib/db/types'
import type { Role } from '@/lib/rbac'

/**
 * Calendar feeds against the local stack: only owners and admins make them; a feed's URL answers
 * with the business's (or one staff member's) bookings, names only, nothing private; a new link
 * stops the old one, and turning a feed off stops it. Uses dates in mid-2027 (inside the feed's
 * year ahead) and cleans up.
 */
const mocks = vi.hoisted(() => ({ role: 'owner' as Role }))
vi.mock('@/lib/supabase/admin', async () => {
  const { adminClient: local } = await import('./local')
  return { createAdminClient: () => local() }
})
vi.mock('@/lib/auth/access', async () => {
  const { mockRequireAccess, businessWith } = await import('./local')
  return {
    requireBusinessAccess: mockRequireAccess({
      role: () => mocks.role,
      userId: () => ownerId,
      business: (id, db) => businessWith(db, id, 'slug'),
    }),
  }
})
vi.mock('@/lib/activity', async (original) => ({ ...(await original<object>()), recordActivity: async () => {} }))

const { createFeed, turnOffFeed } = await import('@/lib/calendar/actions')
const { GET } = await import('@/app/api/calendar/[file]/route')

const admin = adminClient()
const startedAt = new Date().toISOString()
const bookings: string[] = []
let ownerId = ''
let staffId = ''
let otherStaffId = ''
let customerId = ''
const EMAIL = `feeds.test.${Date.now()}@example.com`
// Test Bakery (preorders only, no appointment service): the business a staff feed shouldn't offer
const BAKERY_ID = '44444444-4444-4444-8444-444444444444'
let bakeryStaffId = ''

async function book(startIso: string, status: string, staff: string) {
  const start = new Date(startIso)
  const { data: id, error } = await admin.rpc('create_booking', {
    p: {
      business_id: SEED.businessId, reference: `FD${Math.random().toString(36).slice(2, 7).toUpperCase()}`, type: 'appointment', status, customer_id: customerId, staff_id: staff,
      starts_at: start.toISOString(), ends_at: new Date(start.getTime() + 3_600_000).toISOString(), local_date: startIso.slice(0, 10), buffer_after_min: 0, audit: [],
      notes: 'Private note: allergic to acetone', items_snapshot: [{ itemId: null, name: 'Feed Pedicure', quantity: 1, options: [], notes: null }],
    } as unknown as Json,
  })
  if (error) throw new Error(error.message)
  bookings.push(id as string)
  return id as string
}

async function fetchFeed(url: string) {
  const file = url.split('/').pop()!
  const res = await GET(new Request(url), { params: Promise.resolve({ file }) })
  return { status: res.status, type: res.headers.get('content-type'), body: await res.text() }
}

async function makeFeed(staff: string | null) {
  const result = await createFeed({ businessId: SEED.businessId, staffId: staff })
  if (!result.ok) throw new Error(result.error)
  return result.data.url
}

const liveFeeds = async () => (await admin.from('calendar_feeds').select('id, staff_id').eq('business_id', SEED.businessId).is('revoked_at', null)).data ?? []

beforeAll(async () => {
  const { data: owner } = await admin.from('business_members').select('user_id').eq('business_id', SEED.businessId).eq('role', 'owner').limit(1).single()
  ownerId = owner!.user_id
  const { data: staff } = await admin.from('staff').select('id').eq('business_id', SEED.businessId).eq('is_active', true).order('sort').limit(1).single()
  staffId = staff!.id
  const { data: other, error: otherError } = await admin.from('staff').insert({ business_id: SEED.businessId, name: 'Feed Other' }).select('id').single()
  if (otherError) throw otherError
  otherStaffId = other.id
  const { data: c, error } = await admin.from('customers').insert({ business_id: SEED.businessId, name: 'Fiona Feed', email: EMAIL, phone: '+15550104477' }).select('id').single()
  if (error) throw error
  customerId = c.id
  const { data: bakeryStaff, error: bakeryStaffError } = await admin.from('staff').insert({ business_id: BAKERY_ID, name: 'Test Bakery' }).select('id').single()
  if (bakeryStaffError) throw bakeryStaffError
  bakeryStaffId = bakeryStaff.id
})

afterAll(async () => {
  if (bookings.length) await admin.from('bookings').delete().in('id', bookings)
  await admin.from('calendar_feeds').delete().eq('business_id', SEED.businessId).gte('created_at', startedAt)
  await admin.from('calendar_feeds').delete().eq('business_id', BAKERY_ID).gte('created_at', startedAt)
  await admin.from('staff').delete().eq('id', otherStaffId)
  await admin.from('staff').delete().eq('id', bakeryStaffId)
  await admin.from('customers').delete().eq('id', customerId)
})

describe('calendar feeds', () => {
  it('only owners and admins make a feed', async () => {
    mocks.role = 'member'
    try {
      expect(await createFeed({ businessId: SEED.businessId, staffId: null })).toMatchObject({ ok: false, error: 'forbidden' })
    } finally {
      mocks.role = 'owner'
    }
  })

  it('serves the business’s bookings, names only, with requests tentative and cancels left out', async () => {
    const confirmed = await book('2027-06-14T17:13:00.000Z', 'confirmed', staffId)
    const pending = await book('2027-06-15T17:13:00.000Z', 'pending', otherStaffId)
    const canceled = await book('2027-06-16T17:13:00.000Z', 'canceled', staffId)
    const url = await makeFeed(null)
    expect(url).toMatch(/\/api\/calendar\/[A-Za-z0-9_-]{43}\.ics$/)
    const feed = await fetchFeed(url)
    expect(feed.status).toBe(200)
    expect(feed.type).toBe('text/calendar; charset=utf-8')
    expect(feed.body).toContain(`UID:${confirmed}@`)
    expect(feed.body).toContain('SUMMARY:Feed Pedicure · Fiona Feed')
    expect(feed.body).toContain(`UID:${pending}@`)
    expect(feed.body).toContain('SUMMARY:Requested: Feed Pedicure · Fiona Feed')
    expect(feed.body).toContain('STATUS:TENTATIVE')
    expect(feed.body).not.toContain(canceled)
    // Nothing a calendar server shouldn't keep
    for (const secret of [EMAIL, '5550104477', 'acetone']) expect(feed.body).not.toContain(secret)
  })

  it('a staff member’s feed has only their bookings', async () => {
    const theirs = await book('2027-06-21T17:13:00.000Z', 'confirmed', otherStaffId)
    const notTheirs = await book('2027-06-22T17:13:00.000Z', 'confirmed', staffId)
    const feed = await fetchFeed(await makeFeed(otherStaffId))
    expect(feed.body).toContain(`UID:${theirs}@`)
    expect(feed.body).not.toContain(`UID:${notTheirs}@`)
    expect(feed.body).toContain('X-WR-CALNAME:Test Nails · Feed Other')
  })

  it('a new link stops the old one; turning it off stops the feed', async () => {
    const first = await makeFeed(null)
    const second = await makeFeed(null)
    expect((await fetchFeed(first)).status).toBe(404)
    expect((await fetchFeed(second)).status).toBe(200)
    const business = (await liveFeeds()).filter((f) => !f.staff_id)
    expect(business).toHaveLength(1)
    expect(await turnOffFeed({ businessId: SEED.businessId, feedId: business[0].id })).toEqual({ ok: true, data: null })
    expect((await fetchFeed(second)).status).toBe(404)
    // Turning it off twice: the second finds nothing to stop
    expect(await turnOffFeed({ businessId: SEED.businessId, feedId: business[0].id })).toMatchObject({ ok: false, error: 'changed' })
  })

  it('an operator turning booking off for the business stops its feed, and turning it back on serves it again', async () => {
    const url = await makeFeed(null)
    expect((await fetchFeed(url)).status).toBe(200)
    const set = async (booking: boolean | null) => {
      const { error } = await admin.rpc('operator_update_business', { p_business: SEED.businessId, p_patch: { entitlements: { booking } }, p_actor: 'feeds-test@example.com' })
      if (error) throw new Error(error.message)
    }
    try {
      await set(false)
      expect((await fetchFeed(url)).status).toBe(404)
    } finally {
      await set(null)
      await admin.from('platform_activity').delete().eq('actor_email', 'feeds-test@example.com')
    }
    expect((await fetchFeed(url)).status).toBe(200)
  })

  it('answers 404 to anything but a live token', async () => {
    for (const file of ['nope.ics', `${'a'.repeat(43)}.ics`, `${'a'.repeat(43)}`, '../x.ics']) {
      expect((await fetchFeed(`http://app.localhost:3000/api/calendar/${file}`)).status).toBe(404)
    }
  })

  it('a staff member who leaves stops their feed', async () => {
    const url = await makeFeed(otherStaffId)
    await admin.from('staff').update({ is_active: false }).eq('id', otherStaffId)
    try {
      expect((await fetchFeed(url)).status).toBe(404)
    } finally {
      await admin.from('staff').update({ is_active: true }).eq('id', otherStaffId)
    }
  })

  it('refuses a staff feed for a business that takes no appointments (preorders only)', async () => {
    expect(await createFeed({ businessId: BAKERY_ID, staffId: bakeryStaffId })).toMatchObject({ ok: false, error: 'not_available' })
    // The business-wide feed still works
    expect((await createFeed({ businessId: BAKERY_ID, staffId: null })).ok).toBe(true)
  })

  it('marks when a calendar last fetched it, at most hourly', async () => {
    const url = await makeFeed(null)
    await fetchFeed(url)
    const { data: one } = await admin.from('calendar_feeds').select('id, last_fetched_at').eq('business_id', SEED.businessId).is('staff_id', null).is('revoked_at', null).single()
    expect(one!.last_fetched_at).not.toBeNull()
    await fetchFeed(url)
    const { data: two } = await admin.from('calendar_feeds').select('last_fetched_at').eq('id', one!.id).single()
    expect(two!.last_fetched_at).toBe(one!.last_fetched_at)
  })
})
