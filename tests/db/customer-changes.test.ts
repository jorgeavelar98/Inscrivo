import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { SEED, adminClient, anonClient, changeBookingSettings, userClient } from './local'
import type { Json } from '@/lib/db/types'

/**
 * Phase 6 in the database: reschedule_booking (the version check, the double-booking guard under
 * a race, the daily cap leaving the booking itself out, the staff member's business, who may call
 * it), the 'customer' activity actor, and calendar feeds (one live feed per scope, RLS). Uses
 * dates in 2031 and cleans up after itself.
 */
const admin = adminClient()
const BAKERY_ID = '44444444-4444-4444-8444-444444444444'
let staffId = ''
let customerId = ''
const created: string[] = []
const extraStaff: string[] = []
const feeds: string[] = []

const minutes = (iso: string, n: number) => new Date(new Date(iso).getTime() + n * 60_000).toISOString()

async function book(startIso: string, extra: Record<string, unknown> = {}): Promise<string> {
  const p = {
    business_id: SEED.businessId,
    reference: `R${Math.random().toString(36).slice(2, 8).toUpperCase()}`,
    type: 'appointment',
    status: 'confirmed',
    customer_id: customerId,
    staff_id: staffId,
    starts_at: startIso,
    ends_at: minutes(startIso, 60),
    local_date: startIso.slice(0, 10),
    buffer_after_min: 10,
    audit: [],
    ...extra,
  }
  const { data, error } = await admin.rpc('create_booking', { p: p as unknown as Json })
  if (error) throw new Error(`create_booking: ${error.message}`)
  created.push(data as string)
  return data as string
}

async function versionOf(id: string): Promise<number> {
  const { data, error } = await admin.from('bookings').select('version').eq('id', id).single()
  if (error) throw error
  return data.version
}

function move(id: string, version: number, startIso: string, opts: { staff?: string; buffer?: number } = {}) {
  return admin.rpc('reschedule_booking', {
    p_booking_id: id,
    p_expected_version: version,
    p_staff_id: opts.staff ?? staffId,
    p_starts_at: startIso,
    p_ends_at: minutes(startIso, 60),
    p_local_date: startIso.slice(0, 10),
    p_buffer_min: opts.buffer ?? 10,
    p_audit: { at: new Date().toISOString(), actor: 'customer', action: 'rescheduled', note: null } as unknown as Json,
  })
}

beforeAll(async () => {
  const { data: staff } = await admin.from('staff').select('id').eq('business_id', SEED.businessId).eq('is_active', true).order('sort').limit(1).single()
  staffId = staff!.id
  const { data: customer, error } = await admin.from('customers').insert({ business_id: SEED.businessId, name: 'customer-changes.test', email: `customer-changes.${Date.now()}@example.com` }).select('id').single()
  if (error) throw error
  customerId = customer.id
})

afterAll(async () => {
  if (created.length) await admin.from('bookings').delete().in('id', created)
  await admin.from('customers').delete().eq('id', customerId)
  if (extraStaff.length) await admin.from('staff').delete().in('id', extraStaff)
  if (feeds.length) await admin.from('calendar_feeds').delete().in('id', feeds)
  await admin.from('business_activity').delete().eq('action', 'test.customer_changes')
})

describe('reschedule_booking', () => {
  it('moves the booking, its blocked time and day, at the version the customer saw', async () => {
    const id = await book('2031-01-06T17:00:00.000Z')
    const v = await versionOf(id)
    const { data, error } = await move(id, v, '2031-01-08T19:00:00.000Z', { buffer: 15 })
    expect(error).toBeNull()
    expect(data).toBe(v + 1)
    const { data: row } = await admin.from('bookings').select('starts_at, ends_at, local_date, blocked_range, status, audit').eq('id', id).single()
    expect(new Date(row!.starts_at!).toISOString()).toBe('2031-01-08T19:00:00.000Z')
    expect(new Date(row!.ends_at!).toISOString()).toBe('2031-01-08T20:00:00.000Z')
    expect(row!.local_date).toBe('2031-01-08')
    expect(row!.blocked_range).toContain('2031-01-08 20:15:00')
    expect(row!.status).toBe('confirmed')
    expect((row!.audit as { action: string }[]).at(-1)?.action).toBe('rescheduled')
  })

  it('refuses a booking that changed since the customer saw it', async () => {
    const id = await book('2031-01-13T17:00:00.000Z')
    const v = await versionOf(id)
    // A payment or an owner's change lands first
    await admin.from('bookings').update({ internal_notes: 'changed' }).eq('id', id)
    const { error } = await move(id, v, '2031-01-13T20:00:00.000Z')
    expect(error?.message).toContain('STALE')
    const { data: row } = await admin.from('bookings').select('starts_at').eq('id', id).single()
    expect(new Date(row!.starts_at!).toISOString()).toBe('2031-01-13T17:00:00.000Z')
  })

  it('lets only one of two customers racing for the same time have it', async () => {
    const a = await book('2031-01-20T17:00:00.000Z')
    const b = await book('2031-01-20T19:00:00.000Z')
    const [va, vb] = await Promise.all([versionOf(a), versionOf(b)])
    const results = await Promise.all([move(a, va, '2031-01-21T18:00:00.000Z'), move(b, vb, '2031-01-21T18:00:00.000Z')])
    const errors = results.map((r) => r.error?.message ?? null)
    expect(errors.filter((e) => e === null)).toHaveLength(1)
    expect(errors.filter((e) => e?.includes('SLOT_TAKEN'))).toHaveLength(1)
  })

  it('never moves onto another booking or its buffer', async () => {
    await book('2031-01-27T17:00:00.000Z')
    const mover = await book('2031-01-27T20:00:00.000Z')
    // 17:00–18:00 plus 10 minutes of buffer: 18:05 overlaps it
    const { error } = await move(mover, await versionOf(mover), '2031-01-27T18:05:00.000Z')
    expect(error?.message).toContain('SLOT_TAKEN')
    const ok = await move(mover, await versionOf(mover), '2031-01-27T18:10:00.000Z')
    expect(ok.error).toBeNull()
  })

  it('frees a slot from a hold past its expiry', async () => {
    const hold = await book('2031-02-03T17:00:00.000Z', { status: 'awaiting_payment', hold_expires_at: new Date(Date.now() - 86_400_000).toISOString() })
    const mover = await book('2031-02-03T20:00:00.000Z')
    const { error } = await move(mover, await versionOf(mover), '2031-02-03T17:00:00.000Z')
    expect(error).toBeNull()
    const { data } = await admin.from('bookings').select('status').eq('id', hold).single()
    expect(data!.status).toBe('expired')
  })

  it('keeps the day under its cap, without counting the booking itself', async () => {
    const restore = await changeBookingSettings(SEED.businessId, (s) => ({ ...s, dailyCap: 1 }))
    try {
      const onDay = await book('2031-02-10T17:00:00.000Z')
      // Moving within its own full day is fine: it holds the day's one place
      expect((await move(onDay, await versionOf(onDay), '2031-02-10T21:00:00.000Z')).error).toBeNull()
      const other = await book('2031-02-11T17:00:00.000Z')
      const { error } = await move(other, await versionOf(other), '2031-02-10T17:00:00.000Z')
      expect(error?.message).toContain('DAILY_CAP_REACHED')
    } finally {
      await restore()
    }
  })

  it('moves only pending or confirmed appointments', async () => {
    const id = await book('2031-02-17T17:00:00.000Z', { status: 'pending' })
    expect((await move(id, await versionOf(id), '2031-02-17T19:00:00.000Z')).error).toBeNull()
    await admin.from('bookings').update({ status: 'canceled' }).eq('id', id)
    const { error } = await move(id, await versionOf(id), '2031-02-17T21:00:00.000Z')
    expect(error?.message).toContain('WRONG_STATUS')
    const missing = await move('00000000-0000-4000-8000-000000000000', 1, '2031-02-17T21:00:00.000Z')
    expect(missing.error?.code).toBe('P0002')
  })

  it('refuses another business’s staff member, and an inactive one', async () => {
    const { data: foreign, error } = await admin.from('staff').insert({ business_id: BAKERY_ID, name: 'Elsewhere' }).select('id').single()
    if (error) throw error
    extraStaff.push(foreign.id)
    const { data: retired } = await admin.from('staff').insert({ business_id: SEED.businessId, name: 'Retired', is_active: false }).select('id').single()
    extraStaff.push(retired!.id)
    const id = await book('2031-02-24T17:00:00.000Z')
    for (const staff of [foreign.id, retired!.id]) {
      const r = await move(id, await versionOf(id), '2031-02-24T19:00:00.000Z', { staff })
      expect(r.error?.message).toContain('STAFF_INVALID')
    }
  })

  it('runs for the server only: not for visitors or the business’s own members', async () => {
    const id = await book('2031-03-03T17:00:00.000Z')
    const v = await versionOf(id)
    const { client: owner } = await userClient(SEED.ownerEmail)
    for (const client of [anonClient(), owner]) {
      const { error } = await client.rpc('reschedule_booking', {
        p_booking_id: id, p_expected_version: v, p_staff_id: staffId,
        p_starts_at: '2031-03-03T19:00:00.000Z', p_ends_at: '2031-03-03T20:00:00.000Z', p_local_date: '2031-03-03', p_buffer_min: 0,
        p_audit: { at: new Date().toISOString(), actor: 'customer', action: 'rescheduled' } as unknown as Json,
      })
      expect(error?.message).toMatch(/permission denied/)
    }
    expect(await versionOf(id)).toBe(v)
  })
})

describe('customer activity', () => {
  it('records a customer as the actor', async () => {
    const { error } = await admin.from('business_activity').insert({ business_id: SEED.businessId, via: 'customer', action: 'test.customer_changes', details: {} })
    expect(error).toBeNull()
  })
})

describe('calendar_feeds', () => {
  it('has one live feed per business and per staff member; a revoked one makes room', async () => {
    await admin.from('calendar_feeds').update({ revoked_at: new Date().toISOString() }).eq('business_id', SEED.businessId).is('revoked_at', null)
    const add = (staff: string | null) => admin.from('calendar_feeds').insert({ business_id: SEED.businessId, staff_id: staff, token_hash: `test-${Math.random()}` }).select('id').single()
    const first = await add(null)
    expect(first.error).toBeNull()
    feeds.push(first.data!.id)
    const second = await add(null)
    expect(second.error?.code).toBe('23505')
    const staffFeed = await add(staffId)
    expect(staffFeed.error).toBeNull()
    feeds.push(staffFeed.data!.id)
    await admin.from('calendar_feeds').update({ revoked_at: new Date().toISOString() }).eq('id', first.data!.id)
    const again = await add(null)
    expect(again.error).toBeNull()
    feeds.push(again.data!.id)
  })

  it('shows feeds only to the business’s members, and lets none of them write', async () => {
    const { data: live } = await admin.from('calendar_feeds').select('id').eq('business_id', SEED.businessId).is('revoked_at', null)
    expect(live!.length).toBeGreaterThan(0)
    const { client: owner } = await userClient(SEED.ownerEmail)
    const { client: outsider } = await userClient('outsider.feeds@example.com')
    expect((await owner.from('calendar_feeds').select('id').eq('business_id', SEED.businessId)).data?.length).toBeGreaterThan(0)
    expect((await outsider.from('calendar_feeds').select('id').eq('business_id', SEED.businessId)).data).toEqual([])
    expect((await anonClient().from('calendar_feeds').select('id').eq('business_id', SEED.businessId)).data ?? []).toEqual([])
    // Feeds are made and reset by the server after its permission check, never by a client
    const insert = await owner.from('calendar_feeds').insert({ business_id: SEED.businessId, token_hash: 'forged' })
    expect(insert.error).not.toBeNull()
    const revoke = await owner.from('calendar_feeds').update({ revoked_at: new Date().toISOString() }).eq('business_id', SEED.businessId).select('id')
    expect(revoke.data ?? []).toEqual([])
  })
})
