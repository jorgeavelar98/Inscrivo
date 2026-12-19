import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { SEED, adminClient, anonClient, userClient } from './local'
import { currentSubscription } from '@/lib/billing/current'
import type { Json } from '@/lib/db/types'

/**
 * Phase 8's tables and functions (migration 20261217100000_billing.sql) on the local stack:
 * who can read and write billing rows, how record_subscription applies what Stripe reports
 * (live, overdue, ended, stale, other mode, a second subscription), the lock the tick applies,
 * the ranking shared with src/lib/billing/current.ts, and the reminders a lock marks again.
 * Each test makes its own business and cleans up; the platform row is put back after.
 */
const admin = adminClient()
const businesses: string[] = []
let platformBefore: { lockout_days: number; billing_livemode: boolean; lock_takes_site_down: boolean }

async function makeBusiness(name = 'Billing Test'): Promise<string> {
  const id = crypto.randomUUID()
  const { error } = await admin.from('businesses').insert({ id, slug: `bill-${id.slice(0, 8)}`, name, vertical: 'services', timezone: 'America/Los_Angeles' })
  if (error) throw new Error(error.message)
  businesses.push(id)
  return id
}

let seq = 0
const DAY = 86_400_000
const ago = (days: number) => new Date(Date.now() - days * DAY).toISOString()

interface Sub {
  business: string
  status: string
  id?: string
  livemode?: boolean
  plan?: string | null
  createdDaysAgo?: number
  syncedAt?: string
  lapseSince?: string | null
  endedAt?: string | null
  monthly?: number
}

async function record(s: Sub) {
  const { data, error } = await admin.rpc('record_subscription', {
    p: {
      business_id: s.business,
      livemode: s.livemode ?? false,
      customer_id: `cus_${s.business.slice(0, 8)}`,
      subscription_id: s.id ?? `sub_${++seq}_${s.business.slice(0, 6)}`,
      price_id: 'price_x',
      plan: s.plan === undefined ? 'custom' : s.plan,
      monthly_cents: s.monthly ?? 2500,
      currency: 'usd',
      status: s.status,
      created_at: ago(s.createdDaysAgo ?? 1),
      current_period_end: ago(-29),
      cancel_at: null,
      ended_at: s.endedAt ?? null,
      lapse_since: s.lapseSince === undefined ? null : s.lapseSince,
      synced_at: s.syncedAt ?? new Date().toISOString(),
    } as unknown as Json,
  })
  if (error) throw new Error(error.message)
  return data as unknown as { outcome: string; current: string; extras: string[]; state_before: string; state_after: string; was_locked: boolean; locked: boolean }
}

const billing = async (id: string) => (await admin.from('business_billing').select('*').eq('business_id', id).single()).data!
const activity = async (id: string) => ((await admin.from('business_activity').select('action').eq('business_id', id)).data ?? []).map((a) => a.action)
const planOf = async (id: string) => (await admin.from('businesses').select('plan').eq('id', id).single()).data!.plan
const locks = async (now = new Date()) => {
  const { data, error } = await admin.rpc('sync_billing_locks', { p_now: now.toISOString() })
  if (error) throw new Error(error.message)
  return data ?? []
}

beforeAll(async () => {
  const { data } = await admin.from('platform_settings').select('lockout_days, billing_livemode, lock_takes_site_down').single()
  platformBefore = data!
  // This suite bills in test mode, as the local seed does
  await admin.from('platform_settings').update({ billing_livemode: false, lockout_days: 14 }).eq('id', true)
})

beforeEach(async () => {
  await admin.from('platform_settings').update({ billing_livemode: false, lockout_days: 14 }).eq('id', true)
})

afterAll(async () => {
  await admin.from('platform_settings').update(platformBefore).eq('id', true)
  if (businesses.length) await admin.from('businesses').delete().in('id', businesses)
})

describe('new businesses and plans', () => {
  it('every business gets a billing row, a demo one, with no fee and the platform lockout', async () => {
    const id = await makeBusiness()
    expect(await billing(id)).toMatchObject({ billing_state: 'demo', locked_at: null, billing_lapse_at: null, lockout_days: null, lock_takes_site_down: null, deposit_fee_bps: 0 })
    expect(await planOf(id)).toBe('custom')
  })

  it('the seed business was backfilled', async () => {
    expect(await billing(SEED.businessId)).toMatchObject({ billing_state: 'demo', locked_at: null })
  })

  it('refuses a plan that no longer exists, a fee beyond the cap, and a second platform row', async () => {
    const id = await makeBusiness()
    expect((await admin.from('businesses').update({ plan: 'free' }).eq('id', id)).error).not.toBeNull()
    expect((await admin.from('business_billing').update({ deposit_fee_bps: 2501 }).eq('business_id', id)).error).not.toBeNull()
    expect((await admin.from('business_billing').update({ lockout_days: 366 }).eq('business_id', id)).error).not.toBeNull()
    expect((await admin.from('platform_settings').insert({ id: false, contact_inbox: 'second@example.com' })).error).not.toBeNull()
  })

  it('an offer is a fixed plan without amounts, or a custom one with a monthly amount', async () => {
    const id = await makeBusiness()
    expect((await admin.from('billing_offers').insert({ business_id: id, plan: 'standard' })).error).toBeNull()
    expect((await admin.from('billing_offers').update({ monthly_cents: 9900 }).eq('business_id', id)).error).not.toBeNull()
    expect((await admin.from('billing_offers').update({ plan: 'custom' }).eq('business_id', id)).error).not.toBeNull()
    expect((await admin.from('billing_offers').update({ plan: 'custom', monthly_cents: 2500, setup_cents: 10000 }).eq('business_id', id)).error).toBeNull()
    // One current offer per business
    expect((await admin.from('billing_offers').insert({ business_id: id, plan: 'basic' })).error).not.toBeNull()
  })
})

describe('who can read and write billing rows', () => {
  let otherId = ''
  beforeAll(async () => {
    otherId = await makeBusiness('Someone Else')
    await admin.from('billing_offers').insert({ business_id: otherId, plan: 'pro' })
    await record({ business: otherId, status: 'active' })
    await admin.from('billing_customers').insert({ business_id: otherId, livemode: false, stripe_customer_id: `cus_rls_${otherId.slice(0, 8)}` })
    await admin.from('billing_offers').upsert({ business_id: SEED.businessId, plan: 'standard' }, { onConflict: 'business_id' })
    await record({ business: SEED.businessId, status: 'active' })
  })
  afterAll(async () => {
    await admin.from('billing_subscriptions').delete().eq('business_id', SEED.businessId)
    await admin.from('billing_offers').delete().eq('business_id', SEED.businessId)
    await admin.from('business_billing').update({ billing_state: 'demo', locked_at: null, billing_lapse_at: null }).eq('business_id', SEED.businessId)
    await admin.from('businesses').update({ plan: 'custom' }).eq('id', SEED.businessId)
  })

  it("an owner reads their own business's billing and no other's", async () => {
    const { client } = await userClient(SEED.ownerEmail)
    expect((await client.from('business_billing').select('business_id').eq('business_id', SEED.businessId)).data).toHaveLength(1)
    expect((await client.from('billing_offers').select('id').eq('business_id', SEED.businessId)).data).toHaveLength(1)
    expect((await client.from('billing_subscriptions').select('id').eq('business_id', SEED.businessId)).data).toHaveLength(1)
    for (const table of ['business_billing', 'billing_offers', 'billing_subscriptions'] as const) {
      const { data, error } = await client.from(table).select('business_id').eq('business_id', otherId)
      expect(error).toBeNull()
      expect(data).toEqual([])
    }
  })

  it('nobody reads customers, platform settings or the platform log through the API', async () => {
    const { client } = await userClient(SEED.ownerEmail)
    for (const table of ['billing_customers', 'platform_settings', 'platform_activity'] as const) {
      for (const c of [client, anonClient()]) {
        const { data } = await c.from(table).select('*')
        expect(data ?? []).toEqual([])
      }
    }
  })

  it('anonymous visitors read no billing', async () => {
    const anon = anonClient()
    for (const table of ['business_billing', 'billing_offers', 'billing_subscriptions'] as const) {
      const { data } = await anon.from(table).select('*')
      expect(data ?? []).toEqual([])
    }
  })

  it('an owner changes nothing: not their own state, lock, fee, offer, subscription or plan', async () => {
    const { client } = await userClient(SEED.ownerEmail)
    const before = await billing(SEED.businessId)
    await client.from('business_billing').update({ billing_state: 'comped', locked_at: null, deposit_fee_bps: 0, lockout_days: 365 }).eq('business_id', SEED.businessId)
    await client.from('billing_offers').update({ plan: 'basic' }).eq('business_id', SEED.businessId)
    await client.from('billing_subscriptions').update({ status: 'canceled' }).eq('business_id', SEED.businessId)
    await client.from('businesses').update({ plan: 'basic' }).eq('id', SEED.businessId)
    expect((await client.from('billing_offers').insert({ business_id: otherId, plan: 'basic' })).error).not.toBeNull()
    await client.from('billing_subscriptions').delete().eq('business_id', SEED.businessId)
    expect(await billing(SEED.businessId)).toEqual(before)
    expect((await admin.from('billing_offers').select('plan').eq('business_id', SEED.businessId).single()).data!.plan).toBe('standard')
    expect((await admin.from('billing_subscriptions').select('status').eq('business_id', SEED.businessId).single()).data!.status).toBe('active')
    expect(await planOf(SEED.businessId)).not.toBe('basic')
  })

  it('only the service role runs the billing functions', async () => {
    const { client } = await userClient(SEED.ownerEmail)
    for (const c of [client, anonClient()]) {
      expect((await c.rpc('record_subscription', { p: { business_id: SEED.businessId } as unknown as Json })).error).not.toBeNull()
      expect((await c.rpc('sync_billing_locks')).error).not.toBeNull()
      expect((await c.rpc('current_subscription_id', { p_business: SEED.businessId, p_livemode: false })).error).not.toBeNull()
    }
  })
})

describe('record_subscription', () => {
  it('a live subscription makes the business subscribed on its plan, with no lapse and no lock', async () => {
    const id = await makeBusiness()
    await admin.from('business_billing').update({ billing_state: 'offered' }).eq('business_id', id)
    const r = await record({ business: id, status: 'active', plan: 'pro' })
    expect(r).toMatchObject({ outcome: 'applied', extras: [] })
    expect(await billing(id)).toMatchObject({ billing_state: 'subscribed', billing_lapse_at: null, locked_at: null })
    expect(await planOf(id)).toBe('pro')
    // The state change marked the business for announcing, and logged the move it made
    expect((await billing(id)).announce_due_at).not.toBeNull()
    expect(await activity(id)).toContain('billing.subscribed')
  })

  it('an unknown business is reported, not stored', async () => {
    const r = await record({ business: crypto.randomUUID(), status: 'active' }).catch((e: Error) => e)
    // No business_billing row: answered, not an error from a foreign key
    expect(r).toMatchObject({ outcome: 'unknown_business' })
  })

  it('an unfinished checkout changes nothing about the business', async () => {
    const id = await makeBusiness()
    await admin.from('business_billing').update({ billing_state: 'offered' }).eq('business_id', id)
    await record({ business: id, status: 'incomplete', plan: 'pro' })
    await record({ business: id, status: 'incomplete_expired', plan: 'pro' })
    expect(await billing(id)).toMatchObject({ billing_state: 'offered', billing_lapse_at: null })
    expect(await planOf(id)).toBe('custom')
  })

  it('an older read of a subscription never overwrites a newer one (events out of order)', async () => {
    const id = await makeBusiness()
    const sub = `sub_order_${id.slice(0, 6)}`
    const newer = new Date().toISOString()
    const older = new Date(Date.now() - 60_000).toISOString()
    await record({ business: id, id: sub, status: 'past_due', syncedAt: newer, lapseSince: ago(0) })
    const late = await record({ business: id, id: sub, status: 'active', syncedAt: older })
    expect(late.outcome).toBe('stale')
    const row = (await admin.from('billing_subscriptions').select('status').eq('stripe_subscription_id', sub).single()).data!
    expect(row.status).toBe('past_due')
    expect((await billing(id)).billing_lapse_at).not.toBeNull()
  })

  it('a repeated read changes nothing more', async () => {
    const id = await makeBusiness()
    const sub = `sub_repeat_${id.slice(0, 6)}`
    const at = new Date().toISOString()
    await record({ business: id, id: sub, status: 'active', syncedAt: at })
    expect((await record({ business: id, id: sub, status: 'active', syncedAt: at })).outcome).toBe('applied')
    const rows = await admin.from('billing_subscriptions').select('id').eq('business_id', id)
    expect(rows.data).toHaveLength(1)
  })

  it('a payment going overdue starts the lapse clock once and keeps the earliest date', async () => {
    const id = await makeBusiness()
    const sub = `sub_late_${id.slice(0, 6)}`
    await record({ business: id, id: sub, status: 'active', syncedAt: ago(3) })
    const first = ago(2)
    await record({ business: id, id: sub, status: 'past_due', syncedAt: ago(2), lapseSince: first })
    await record({ business: id, id: sub, status: 'unpaid', syncedAt: ago(1), lapseSince: ago(1) })
    const b = await billing(id)
    expect(b.billing_state).toBe('subscribed')
    expect(new Date(b.billing_lapse_at!).getTime()).toBeCloseTo(new Date(first).getTime(), -3)
  })

  it('paying again clears the lapse and lifts the lock at once', async () => {
    const id = await makeBusiness()
    const sub = `sub_pay_${id.slice(0, 6)}`
    await record({ business: id, id: sub, status: 'active', syncedAt: ago(30) })
    await record({ business: id, id: sub, status: 'past_due', syncedAt: ago(20), lapseSince: ago(20) })
    expect((await locks()).filter((l) => l.business_id === id)).toEqual([{ business_id: id, locked: true }])
    expect((await billing(id)).locked_at).not.toBeNull()
    const paid = await record({ business: id, id: sub, status: 'active' })
    expect(paid).toMatchObject({ outcome: 'applied' })
    // The lock it lifted stays on the row, so the unlock email has an occurrence of its own
    expect(await billing(id)).toMatchObject({ locked_at: null, billing_lapse_at: null })
    expect((await billing(id)).last_locked_at).not.toBeNull()
    expect(await activity(id)).toContain('billing.unlocked')
  })

  it('a canceled subscription starts the clock on the day it ended, only for a business that was subscribed', async () => {
    const abandoned = await makeBusiness()
    await record({ business: abandoned, status: 'canceled', endedAt: ago(1), lapseSince: ago(1) })
    expect(await billing(abandoned)).toMatchObject({ billing_state: 'demo', billing_lapse_at: null })

    const id = await makeBusiness()
    const sub = `sub_end_${id.slice(0, 6)}`
    await record({ business: id, id: sub, status: 'active', syncedAt: ago(40) })
    await record({ business: id, id: sub, status: 'canceled', endedAt: ago(5), lapseSince: ago(5) })
    const b = await billing(id)
    expect(b.billing_state).toBe('subscribed')
    expect(new Date(b.billing_lapse_at!).getTime()).toBeCloseTo(new Date(ago(5)).getTime(), -3)
    // 14 days from the end, not from the sync: still a warning
    expect((await locks()).some((l) => l.business_id === id)).toBe(false)
  })

  it('a subscription of the other Stripe mode is stored and changes nothing', async () => {
    const id = await makeBusiness()
    const r = await record({ business: id, status: 'active', livemode: true, plan: 'pro' })
    expect(r.outcome).toBe('applied')
    expect(await billing(id)).toMatchObject({ billing_state: 'demo' })
    expect(await planOf(id)).toBe('custom')
    expect((await admin.from('billing_subscriptions').select('livemode').eq('business_id', id)).data).toEqual([{ livemode: true }])
    // The same database, billing live: the live one counts, a test one doesn't
    await admin.from('platform_settings').update({ billing_livemode: true }).eq('id', true)
    await record({ business: id, status: 'active', livemode: true, plan: 'pro' })
    expect(await billing(id)).toMatchObject({ billing_state: 'subscribed' })
    const test = await makeBusiness()
    await record({ business: test, status: 'past_due', livemode: false, lapseSince: ago(30) })
    expect(await billing(test)).toMatchObject({ billing_state: 'demo', billing_lapse_at: null })
  })

  it('a second payment never replaces the subscription on file, and is reported', async () => {
    const id = await makeBusiness()
    const first = `sub_first_${id.slice(0, 6)}`
    const second = `sub_second_${id.slice(0, 6)}`
    await record({ business: id, id: first, status: 'active', createdDaysAgo: 10, plan: 'standard' })
    const r = await record({ business: id, id: second, status: 'active', createdDaysAgo: 0, plan: 'pro' })
    expect(r.current).toBe(first)
    expect(r.extras).toEqual([second])
    expect(await planOf(id)).toBe('standard')
    // When the first ends, the second takes over on its own plan
    const ended = await record({ business: id, id: first, status: 'canceled', createdDaysAgo: 10, endedAt: ago(0), lapseSince: ago(0), plan: 'standard' })
    expect(ended.current).toBe(second)
    expect(ended.extras).toEqual([])
    expect(await planOf(id)).toBe('pro')
    expect((await billing(id)).billing_lapse_at).toBeNull()
  })

  it('an unfinished second checkout is not reported', async () => {
    const id = await makeBusiness()
    await record({ business: id, status: 'active', createdDaysAgo: 5 })
    const r = await record({ business: id, status: 'incomplete', createdDaysAgo: 0 })
    expect(r.extras).toEqual([])
  })

  it('a comped or demo business is never locked, whatever Stripe says about a stray subscription', async () => {
    const id = await makeBusiness()
    await admin.from('business_billing').update({ billing_state: 'comped' }).eq('business_id', id)
    await record({ business: id, status: 'canceled', endedAt: ago(90), lapseSince: ago(90) })
    expect((await locks()).some((l) => l.business_id === id)).toBe(false)
    expect((await billing(id)).locked_at).toBeNull()
  })
})

describe('sync_billing_locks', () => {
  async function lapsed(daysAgo: number, own?: number | null) {
    const id = await makeBusiness()
    const sub = `sub_lock_${id.slice(0, 6)}`
    await record({ business: id, id: sub, status: 'active', syncedAt: ago(daysAgo + 1) })
    await record({ business: id, id: sub, status: 'past_due', syncedAt: ago(daysAgo), lapseSince: ago(daysAgo) })
    if (own !== undefined) await admin.from('business_billing').update({ lockout_days: own }).eq('business_id', id)
    return id
  }
  const lockedNow = async (id: string) => (await billing(id)).locked_at !== null

  it('locks after the platform’s days, not before', async () => {
    const warned = await lapsed(13)
    const due = await lapsed(15)
    const changed = (await locks()).map((l) => l.business_id)
    expect(changed).toContain(due)
    expect(changed).not.toContain(warned)
    expect(await lockedNow(warned)).toBe(false)
    expect(await lockedNow(due)).toBe(true)
  })

  it('the business’s own days beat the platform’s', async () => {
    const short = await lapsed(3, 2)
    const long = await lapsed(20, 30)
    const zero = await lapsed(0, 0)
    await locks()
    expect(await lockedNow(short)).toBe(true)
    expect(await lockedNow(long)).toBe(false)
    expect(await lockedNow(zero)).toBe(true)
  })

  it('answers only what it changed, so a second run changes nothing', async () => {
    const id = await lapsed(20)
    expect((await locks()).map((l) => l.business_id)).toContain(id)
    expect((await locks()).filter((l) => l.business_id === id)).toEqual([])
  })

  it('lifts the lock when more days are given, or the business is comped', async () => {
    const extended = await lapsed(20)
    const comped = await lapsed(20)
    await locks()
    expect(await lockedNow(extended)).toBe(true)
    await admin.from('business_billing').update({ lockout_days: 60 }).eq('business_id', extended)
    await admin.from('business_billing').update({ billing_state: 'comped' }).eq('business_id', comped)
    const changed = await locks()
    expect(changed).toEqual(expect.arrayContaining([{ business_id: extended, locked: false }, { business_id: comped, locked: false }]))
    expect(await lockedNow(extended)).toBe(false)
    expect(await lockedNow(comped)).toBe(false)
  })

  it('uses the platform days at the moment it runs', async () => {
    const id = await lapsed(5)
    await locks()
    expect(await lockedNow(id)).toBe(false)
    await admin.from('platform_settings').update({ lockout_days: 3 }).eq('id', true)
    await locks()
    expect(await lockedNow(id)).toBe(true)
  })

  it('never locks a demo, offered or comped business', async () => {
    for (const state of ['demo', 'offered', 'comped']) {
      const id = await makeBusiness()
      await admin.from('business_billing').update({ billing_state: state, billing_lapse_at: ago(100) }).eq('business_id', id)
      await locks()
      expect(await lockedNow(id)).toBe(false)
    }
  })
})

describe('the ranking in SQL matches the one in TypeScript', () => {
  const cases: { name: string; subs: { status: string; days: number }[] }[] = [
    { name: 'two live', subs: [{ status: 'active', days: 10 }, { status: 'trialing', days: 1 }] },
    { name: 'live and overdue', subs: [{ status: 'past_due', days: 30 }, { status: 'active', days: 2 }] },
    { name: 'two overdue', subs: [{ status: 'unpaid', days: 3 }, { status: 'past_due', days: 9 }] },
    { name: 'unpaid and ended', subs: [{ status: 'incomplete', days: 0 }, { status: 'canceled', days: 20 }] },
    { name: 'ended only', subs: [{ status: 'canceled', days: 20 }, { status: 'canceled', days: 5 }, { status: 'incomplete_expired', days: 1 }] },
    { name: 'everything', subs: [{ status: 'canceled', days: 1 }, { status: 'incomplete', days: 0 }, { status: 'paused', days: 4 }, { status: 'active', days: 8 }, { status: 'active', days: 3 }] },
  ]
  for (const c of cases) {
    it(c.name, async () => {
      const id = await makeBusiness()
      const rows = []
      for (const [i, s] of c.subs.entries()) {
        const subId = `sub_rank_${i}_${id.slice(0, 6)}`
        await record({ business: id, id: subId, status: s.status, createdDaysAgo: s.days })
        rows.push({ id: subId, status: s.status, createdAt: ago(s.days) })
      }
      const { data } = await admin.rpc('current_subscription_id', { p_business: id, p_livemode: false })
      expect(data).toBe(currentSubscription(rows)?.id)
    })
  }
})

describe('a lock marks the business’s reminders again', () => {
  // Its own business, not the seeded one: locking the seeded business bumps the reminder rows
  // tests/db/reminders.test.ts is working on, and the two files run side by side.
  it('locking and unlocking bump the reminder schedule of upcoming bookings', async () => {
    const id = await makeBusiness('Lock Reminders')
    const { data: staff, error: staffError } = await admin.from('staff').insert({ business_id: id, name: 'Lock Staff' }).select('id').single()
    if (staffError) throw new Error(staffError.message)
    const { data: customer } = await admin.from('customers').insert({ business_id: id, name: 'Lock Reminder', email: `lock-${Date.now()}@example.com` }).select('id').single()
    const start = new Date('2033-03-01T17:00:00Z')
    const { data: bookingId, error } = await admin.rpc('create_booking', {
      p: {
        business_id: id, reference: `LK${Math.random().toString(36).slice(2, 7).toUpperCase()}`, type: 'appointment', status: 'confirmed', customer_id: customer!.id, staff_id: staff!.id,
        starts_at: start.toISOString(), ends_at: new Date(start.getTime() + 3_600_000).toISOString(), local_date: '2033-03-01', buffer_after_min: 0, audit: [],
        items_snapshot: [{ itemId: null, name: 'Lock Manicure', quantity: 1, options: [], notes: null }],
      } as unknown as Json,
    })
    if (error) throw new Error(error.message)
    const revision = async () => (await admin.from('booking_reminders').select('revision').eq('booking_id', bookingId as string).single()).data!.revision
    const before = await revision()
    await admin.from('business_billing').update({ locked_at: new Date().toISOString() }).eq('business_id', id)
    const locked = await revision()
    expect(locked).toBeGreaterThan(before)
    // A change that isn't a lock or an unlock leaves reminders alone
    await admin.from('business_billing').update({ locked_at: new Date().toISOString() }).eq('business_id', id)
    expect(await revision()).toBe(locked)
    await admin.from('business_billing').update({ locked_at: null }).eq('business_id', id)
    expect(await revision()).toBeGreaterThan(locked)
  })
})

describe('Stripe events without a connected account', () => {
  it('the inbox replays a platform event (no account) like a Connect one', async () => {
    const id = `evt_platform_${Date.now()}`
    const { data: attempts } = await admin.rpc('claim_stripe_event', { p_id: id, p_type: 'invoice.paid', p_account: null as unknown as string, p_livemode: false, p_resource_kind: 'subscription', p_resource_id: 'sub_x', p_retry_at: new Date(Date.now() - 1000).toISOString() })
    expect(attempts).toBe(1)
    try {
      const { data } = await admin.rpc('due_stripe_events', { p_livemode: false, p_limit: 1000 })
      expect(data?.find((e) => e.id === id)).toMatchObject({ resource_kind: 'subscription', resource_id: 'sub_x', account_id: null })
    } finally {
      await admin.schema('inscrivo').from('stripe_events').delete().eq('id', id)
    }
  })
})
