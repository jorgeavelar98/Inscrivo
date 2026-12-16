import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { SEED, adminClient, anonClient, userClient } from './local'
import type { Json } from '@/lib/db/types'

/**
 * Pickup preorders against the local stack (Test Bakery from seed.sql): window capacity under
 * concurrency (create_booking counts orders, reads the window itself), reopening into a full
 * window (transition_booking) and setting a final price (adjust_booking_price). Uses Wednesdays in
 * 2030 (the 10:00–12:00 window holds 2 orders) and cleans up after itself.
 */
const BAKERY = '44444444-4444-4444-8444-444444444444'
const admin = adminClient()
let windowId = ''
let customerId = ''
const created: string[] = []

/** The Wednesday 10:00–12:00 Los Angeles window on `date` (PST, UTC−8). */
const payload = (date: string, extra: Record<string, unknown> = {}) => ({
  business_id: BAKERY,
  reference: `P${Math.random().toString(36).slice(2, 8).toUpperCase()}`,
  type: 'preorder',
  status: 'confirmed',
  customer_id: customerId,
  pickup_window_id: windowId,
  starts_at: `${date}T18:00:00.000Z`,
  ends_at: `${date}T20:00:00.000Z`,
  local_date: date,
  quantity: 12,
  items_snapshot: [{ itemId: null, name: 'Cupcakes', quantity: 12, options: ['Vanilla'], notes: null }],
  audit: [],
  ...extra,
})

async function order(p: Record<string, unknown>) {
  const { data, error } = await admin.rpc('create_booking', { p: p as unknown as Json })
  if (data) created.push(data as string)
  return { id: data as string | null, error: error?.message ?? null }
}

async function transition(id: string, from: string, to: string) {
  const { error } = await admin.rpc('transition_booking', {
    p_booking_id: id, p_expected_status: from, p_to_status: to, p_audit: { at: new Date().toISOString(), actor: 'owner', action: 'test' },
  })
  return error?.message ?? null
}

beforeAll(async () => {
  const { data: w, error: wError } = await admin.from('pickup_windows').select('id').eq('business_id', BAKERY).eq('weekday', 3).eq('start_time', '10:00:00').single()
  if (wError) throw wError
  windowId = w.id
  const { data: customer, error } = await admin.from('customers').insert({ business_id: BAKERY, name: 'preorders.test', email: `preorders.test.${Date.now()}@example.com` }).select('id').single()
  if (error) throw error
  customerId = customer.id
})

afterAll(async () => {
  if (created.length) await admin.from('bookings').delete().in('id', created)
  await admin.from('customers').delete().eq('id', customerId)
  await admin.from('pickup_windows').update({ is_active: true }).eq('id', windowId)
})

describe('pickup capacity', () => {
  it('lets exactly as many simultaneous orders in as the window holds, whatever capacity the caller sends', async () => {
    const results = await Promise.all(Array.from({ length: 6 }, () => order(payload('2030-01-02', { capacity: 100 }))))
    expect(results.filter((r) => r.id)).toHaveLength(2)
    expect(results.filter((r) => r.error?.includes('WINDOW_FULL'))).toHaveLength(4)
  })

  it('counts orders, not units, and other dates separately', async () => {
    expect((await order(payload('2030-01-09', { quantity: 48 }))).id).toBeTruthy()
    expect((await order(payload('2030-01-09', { quantity: 1 }))).id).toBeTruthy()
    expect((await order(payload('2030-01-09', { quantity: 1 }))).error).toContain('WINDOW_FULL')
    expect((await order(payload('2030-01-16'))).id).toBeTruthy()
  })

  it('counts live payment holds but not expired ones', async () => {
    // A day back so a lagging Docker clock still sees it as expired
    const past = new Date(Date.now() - 86_400_000).toISOString()
    const future = new Date(Date.now() + 15 * 60_000).toISOString()
    expect((await order(payload('2030-01-23', { status: 'awaiting_payment', hold_expires_at: past }))).id).toBeTruthy()
    expect((await order(payload('2030-01-23'))).id).toBeTruthy()
    expect((await order(payload('2030-01-23', { status: 'awaiting_payment', hold_expires_at: future }))).id).toBeTruthy()
    expect((await order(payload('2030-01-23'))).error).toContain('WINDOW_FULL')
  })

  it('frees the place when an order is canceled, and refuses to reopen it into a full window', async () => {
    const a = await order(payload('2030-01-30'))
    await order(payload('2030-01-30'))
    expect(await transition(a.id!, 'confirmed', 'canceled')).toBeNull()
    expect((await order(payload('2030-01-30'))).id).toBeTruthy()
    expect(await transition(a.id!, 'canceled', 'pending')).toContain('WINDOW_FULL')
  })

  it('refuses windows that are not this business’s, inactive, or at another time or day', async () => {
    expect((await order(payload('2030-02-06', { business_id: SEED.businessId }))).error).toContain('WINDOW_INVALID')
    expect((await order(payload('2030-02-06', { starts_at: '2030-02-06T19:00:00.000Z' }))).error).toContain('WINDOW_INVALID')
    // 2030-02-07 is a Thursday: same times, wrong weekday for this window
    expect((await order(payload('2030-02-07', { starts_at: '2030-02-07T18:00:00.000Z', ends_at: '2030-02-07T20:00:00.000Z' }))).error).toContain('WINDOW_INVALID')
    expect((await order(payload('2030-02-06', { pickup_window_id: null }))).error).toContain('WINDOW_INVALID')
    await admin.from('pickup_windows').update({ is_active: false }).eq('id', windowId)
    expect((await order(payload('2030-02-06'))).error).toContain('WINDOW_INVALID')
    await admin.from('pickup_windows').update({ is_active: true }).eq('id', windowId)
  })

  it('refuses create_booking to members and visitors', async () => {
    const { client } = await userClient(SEED.ownerEmail)
    expect((await client.rpc('create_booking', { p: payload('2030-02-13') as unknown as Json })).error).not.toBeNull()
    expect((await anonClient().rpc('create_booking', { p: payload('2030-02-13') as unknown as Json })).error).not.toBeNull()
  })
})

describe('adjust_booking_price', () => {
  const args = (id: string, expected: string) => ({
    p_booking_id: id,
    p_expected_status: expected,
    p_pricing: { currency: 'usd', lines: [], subtotalCents: 6000, totalCents: 8000, isEstimate: false, depositCents: 4000, balanceCents: 4000, durationMin: 0 },
    p_payment: { method: null, depositCents: 4000, depositStatus: 'awaiting', paidCents: 0 },
    p_adjust_cents: 2000,
    p_note: 'Three tiers',
    p_audit: { at: new Date().toISOString(), actor: 'owner', action: 'price_adjusted' },
  })

  it('sets the price only from the status the dashboard saw', async () => {
    const { id } = await order(payload('2030-02-20', { status: 'pending' }))
    expect((await admin.rpc('adjust_booking_price', args(id!, 'confirmed'))).error?.message).toContain('WRONG_STATUS')
    expect((await admin.rpc('adjust_booking_price', args(id!, 'pending'))).error).toBeNull()
    const { data } = await admin.from('bookings').select('price_adjustment_cents, adjustment_note, pricing_snapshot, audit').eq('id', id!).single()
    expect(data).toMatchObject({ price_adjustment_cents: 2000, adjustment_note: 'Three tiers', pricing_snapshot: { totalCents: 8000 } })
    expect((data!.audit as unknown[]).length).toBe(1)
  })

  it('is server-only', async () => {
    const { id } = await order(payload('2030-02-27', { status: 'pending' }))
    const { client } = await userClient(SEED.ownerEmail)
    expect((await client.rpc('adjust_booking_price', args(id!, 'pending'))).error).not.toBeNull()
    expect((await anonClient().rpc('adjust_booking_price', args(id!, 'pending'))).error).not.toBeNull()
  })
})
