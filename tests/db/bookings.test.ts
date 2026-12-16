import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { SEED, adminClient, anonClient, userClient } from './local'
import type { Json } from '@/lib/db/types'

/**
 * Bookings against the local stack: who can read them (RLS red team), the double-booking and
 * daily-cap guards under concurrency (create_booking), and owner status changes
 * (transition_booking). Uses dates in 2030 and cleans up after itself.
 */
const admin = adminClient()
let staffId = ''
let customerId = ''
const created: string[] = []

const payload = (startIso: string, minutes: number, extra: Record<string, unknown> = {}) => {
  const start = new Date(startIso)
  const end = new Date(start.getTime() + minutes * 60_000)
  return {
    business_id: SEED.businessId,
    reference: `T${Math.random().toString(36).slice(2, 8).toUpperCase()}`,
    type: 'appointment',
    status: 'confirmed',
    customer_id: customerId,
    staff_id: staffId,
    starts_at: start.toISOString(),
    ends_at: end.toISOString(),
    local_date: startIso.slice(0, 10),
    buffer_after_min: 10,
    audit: [],
    ...extra,
  }
}

/** Runs `fn` with the seeded business's daily cap set, then puts its settings back. */
async function withDailyCap<T>(cap: number, fn: () => Promise<T>): Promise<T> {
  const { data: biz } = await admin.from('businesses').select('booking_settings').eq('id', SEED.businessId).single()
  const settings = biz!.booking_settings as Record<string, Json>
  await admin.from('businesses').update({ booking_settings: { ...settings, dailyCap: cap } }).eq('id', SEED.businessId)
  try {
    return await fn()
  } finally {
    await admin.from('businesses').update({ booking_settings: settings }).eq('id', SEED.businessId)
  }
}

async function book(p: Record<string, unknown>) {
  const { data, error } = await admin.rpc('create_booking', { p: p as unknown as Json })
  if (data) created.push(data as string)
  return { id: data as string | null, error: error?.message ?? null }
}

beforeAll(async () => {
  const { data: staff } = await admin.from('staff').select('id').eq('business_id', SEED.businessId).order('sort').limit(1).single()
  staffId = staff!.id
  const { data: customer, error } = await admin.from('customers').insert({ business_id: SEED.businessId, name: 'bookings.test', email: `bookings.test.${Date.now()}@example.com` }).select('id').single()
  if (error) throw error
  customerId = customer!.id
})

afterAll(async () => {
  if (created.length) await admin.from('bookings').delete().in('id', created)
  await admin.from('customers').delete().eq('id', customerId)
  await admin.from('booking_verifications').delete().eq('destination', 'bookings.test@example.com')
})

describe('booking RLS', () => {
  it('hides bookings, customers and verification codes from anonymous visitors', async () => {
    const { id } = await book(payload('2030-01-07T17:00:00Z', 60))
    expect(id).toBeTruthy()
    await admin.from('booking_verifications').insert({ business_id: SEED.businessId, channel: 'email', destination: 'bookings.test@example.com', code_hash: 'x', expires_at: new Date(Date.now() + 60_000).toISOString() })
    const anon = anonClient()
    for (const table of ['bookings', 'customers', 'booking_verifications', 'notification_log'] as const) {
      const { data } = await anon.from(table).select('id').eq('business_id', SEED.businessId)
      expect(data ?? [], table).toEqual([])
    }
  })

  it('keeps one business’s bookings and customers from another business’s members', async () => {
    const { client } = await userClient('outsider.bookings@example.com')
    const bookings = await client.from('bookings').select('id').eq('business_id', SEED.businessId)
    const customers = await client.from('customers').select('id').eq('business_id', SEED.businessId)
    expect(bookings.data ?? []).toEqual([])
    expect(customers.data ?? []).toEqual([])
  })

  it('lets members read their bookings, but nobody signed in reads verification codes', async () => {
    const { client } = await userClient(SEED.ownerEmail)
    const bookings = await client.from('bookings').select('id').eq('business_id', SEED.businessId).in('id', created)
    expect(bookings.data?.length).toBeGreaterThan(0)
    const codes = await client.from('booking_verifications').select('id').eq('business_id', SEED.businessId)
    expect(codes.data ?? []).toEqual([])
  })

  it('refuses create_booking to anyone but the server', async () => {
    const { client } = await userClient(SEED.ownerEmail)
    const asOwner = await client.rpc('create_booking', { p: payload('2030-01-07T20:00:00Z', 30) as unknown as Json })
    expect(asOwner.error).not.toBeNull()
    const asAnon = await anonClient().rpc('create_booking', { p: payload('2030-01-07T21:00:00Z', 30) as unknown as Json })
    expect(asAnon.error).not.toBeNull()
  })
})

describe('booking guards under concurrency', () => {
  it('lets exactly one of several simultaneous requests take overlapping times', async () => {
    const results = await Promise.all(
      Array.from({ length: 8 }, (_, i) => book(payload(`2030-01-08T17:${String(i * 5).padStart(2, '0')}:00Z`, 60))),
    )
    expect(results.filter((r) => r.id)).toHaveLength(1)
    expect(results.filter((r) => r.error?.includes('SLOT_TAKEN'))).toHaveLength(7)
  })

  it('counts the buffer: the next booking can start only after it', async () => {
    expect((await book(payload('2030-01-09T17:00:00Z', 60))).id).toBeTruthy()
    // 60 min + 10 min buffer: 18:05 clashes, 18:10 is free
    expect((await book(payload('2030-01-09T18:05:00Z', 30))).error).toContain('SLOT_TAKEN')
    expect((await book(payload('2030-01-09T18:10:00Z', 30))).id).toBeTruthy()
  })

  it('holds the daily cap when requests race', async () => {
    const results = await withDailyCap(2, () => Promise.all(
      Array.from({ length: 5 }, (_, i) => book(payload(`2030-01-10T${String(16 + i * 2).padStart(2, '0')}:00:00Z`, 30))),
    ))
    expect(results.filter((r) => r.id)).toHaveLength(2)
    expect(results.filter((r) => r.error?.includes('DAILY_CAP_REACHED'))).toHaveLength(3)
  })

  it('takes the daily cap from the business, never from the caller', async () => {
    await withDailyCap(1, async () => {
      expect((await book(payload('2030-01-12T16:00:00Z', 30, { daily_cap: 999 }))).id).toBeTruthy()
      // A forged cap in the payload changes nothing
      expect((await book(payload('2030-01-12T18:00:00Z', 30, { daily_cap: 999 }))).error).toContain('DAILY_CAP_REACHED')
    })
    // Without a cap in the settings, a payload's cap is ignored too
    expect((await book(payload('2030-01-12T20:00:00Z', 30, { daily_cap: 1 }))).id).toBeTruthy()
  })

  it('frees the time once a booking is canceled', async () => {
    const first = await book(payload('2030-01-11T17:00:00Z', 60))
    await admin.from('bookings').update({ status: 'canceled' }).eq('id', first.id!)
    expect((await book(payload('2030-01-11T17:00:00Z', 60))).id).toBeTruthy()
  })
})

describe('transition_booking', () => {
  const audit = { at: new Date().toISOString(), actor: 'owner', action: 'confirm' } as Json
  const statusOf = async (id: string) => (await admin.from('bookings').select('status, audit, confirmed_at').eq('id', id).single()).data!

  it('is server-only: members, outsiders and anonymous callers can’t call it directly', async () => {
    const { id } = await book(payload('2030-01-15T17:00:00Z', 60, { status: 'pending' }))
    const args = { p_booking_id: id!, p_expected_status: 'pending', p_to_status: 'canceled', p_audit: audit, p_payment: { depositStatus: 'paid' } as Json }
    for (const email of [SEED.ownerEmail, 'outsider.bookings@example.com']) {
      const { client } = await userClient(email)
      expect((await client.rpc('transition_booking', args)).error, email).not.toBeNull()
    }
    expect((await anonClient().rpc('transition_booking', args)).error).not.toBeNull()
    expect((await statusOf(id!)).status).toBe('pending')
  })

  it('changes the status only while the booking is still in the status the dashboard saw', async () => {
    const { id } = await book(payload('2030-01-14T17:00:00Z', 60, { status: 'pending' }))
    const stale = await admin.rpc('transition_booking', { p_booking_id: id!, p_expected_status: 'confirmed', p_to_status: 'canceled', p_audit: audit })
    expect(stale.error?.message).toContain('WRONG_STATUS')
    const ok = await admin.rpc('transition_booking', { p_booking_id: id!, p_expected_status: 'pending', p_to_status: 'confirmed', p_audit: audit })
    expect(ok.error).toBeNull()
    const row = await statusOf(id!)
    expect(row.status).toBe('confirmed')
    expect(row.confirmed_at).not.toBeNull()
    expect((row.audit as unknown[]).length).toBe(1)
  })

  it('lets the owner reopen an appointment on a day already at its daily cap', async () => {
    await withDailyCap(1, async () => {
      const { id } = await book(payload('2030-01-17T16:00:00Z', 30))
      await admin.rpc('transition_booking', { p_booking_id: id!, p_expected_status: 'confirmed', p_to_status: 'canceled', p_audit: audit })
      expect((await book(payload('2030-01-17T18:00:00Z', 30))).id).toBeTruthy()
      // The day is full for customers, but reopening is the owner's own call
      const reopen = await admin.rpc('transition_booking', { p_booking_id: id!, p_expected_status: 'canceled', p_to_status: 'confirmed', p_audit: audit })
      expect(reopen.error).toBeNull()
      expect((await statusOf(id!)).status).toBe('confirmed')
      expect((await book(payload('2030-01-17T20:00:00Z', 30))).error).toContain('DAILY_CAP_REACHED')
    })
  })

  it('refuses to reopen a canceled booking into a time someone else took', async () => {
    const { id } = await book(payload('2030-01-16T17:00:00Z', 60))
    await admin.from('bookings').update({ status: 'canceled' }).eq('id', id!)
    expect((await book(payload('2030-01-16T17:00:00Z', 60))).id).toBeTruthy()
    const reopen = await admin.rpc('transition_booking', { p_booking_id: id!, p_expected_status: 'canceled', p_to_status: 'pending', p_audit: audit })
    expect(reopen.error?.message).toContain('SLOT_TAKEN')
    expect((await statusOf(id!)).status).toBe('canceled')
  })
})
