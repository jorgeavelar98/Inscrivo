import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { SEED, adminClient } from './local'
import type { Json } from '@/lib/db/types'
import type { VerifiedBooker } from '@/lib/booking/public'

/**
 * Customer identity (src/lib/booking/customers.ts, migration 20261215235500_customer_identity):
 * a customer is found only by what they proved. A phone typed with an email sign-in is contact
 * only, so it can't pull someone else's bookings into that customer's /account. Uses dates in
 * 2032 and cleans up.
 */
const mocks = vi.hoisted(() => ({ booker: null as VerifiedBooker | null }))
vi.mock('@/lib/supabase/admin', async () => {
  const { adminClient: local } = await import('./local')
  return { createAdminClient: () => local() }
})
vi.mock('@/lib/booking/public', async (original) => ({
  ...(await original<typeof import('@/lib/booking/public')>()),
  getVerifiedBooker: async () => mocks.booker,
}))

const { upsertCustomer, findCustomerByBooker } = await import('@/lib/booking/customers')
const { customerBookingId, signedInCustomer } = await import('@/lib/booking/customer')
const { customerAccountRows } = await import('@/lib/booking/account')

const admin = adminClient()
const stamp = Date.now()
const attackerEmail = `identity.attacker.${stamp}@example.com`
// A phone no seeded customer has
const victimPhone = `+1555${String(stamp).slice(-7)}`
const customers: string[] = []
const bookings: string[] = []
let staffId = ''

const email = (destination: string): VerifiedBooker => ({ channel: 'email', destination })
const sms = (destination: string): VerifiedBooker => ({ channel: 'sms', destination })

async function customerFor(booker: VerifiedBooker, phone: string | null) {
  const id = await upsertCustomer(admin, SEED.businessId, booker, 'Identity Test', phone, 'en')
  if (!customers.includes(id)) customers.push(id)
  return id
}

async function book(customerId: string, startIso: string) {
  const reference = `ID${Math.random().toString(36).slice(2, 7).toUpperCase()}`
  const { data, error } = await admin.rpc('create_booking', {
    p: {
      business_id: SEED.businessId, reference, type: 'appointment', status: 'confirmed', customer_id: customerId, staff_id: staffId,
      starts_at: startIso, ends_at: new Date(new Date(startIso).getTime() + 3_600_000).toISOString(), local_date: startIso.slice(0, 10),
      buffer_after_min: 0, audit: [],
    } as unknown as Json,
  })
  if (error) throw new Error(error.message)
  bookings.push(data as string)
  return { id: data as string, reference }
}

beforeAll(async () => {
  const { data } = await admin.from('staff').select('id').eq('business_id', SEED.businessId).eq('is_active', true).order('sort').limit(1).single()
  staffId = data!.id
})

afterAll(async () => {
  if (bookings.length) await admin.from('bookings').delete().in('id', bookings)
  if (customers.length) await admin.from('customers').delete().in('id', customers)
})

describe('customer identity', () => {
  it('never lets a typed phone sign anyone in to another person’s bookings', async () => {
    // The attacker signs in by email and types the victim's phone
    const attacker = await customerFor(email(attackerEmail), victimPhone)
    const { data: row } = await admin.from('customers').select('phone, phone_verified_at').eq('id', attacker).single()
    expect(row).toEqual({ phone: victimPhone, phone_verified_at: null })

    // The victim books by SMS: they get their own customer, verified by their phone
    const victim = await customerFor(sms(victimPhone), null)
    expect(victim).not.toBe(attacker)
    const { data: victimRow } = await admin.from('customers').select('phone_verified_at').eq('id', victim).single()
    expect(victimRow!.phone_verified_at).not.toBeNull()
    const victimBooking = await book(victim, '2032-02-03T17:00:00.000Z')

    // Signed in as the attacker: the victim's booking is not theirs
    mocks.booker = email(attackerEmail)
    expect((await signedInCustomer(SEED.businessId))!.id).toBe(attacker)
    expect(await customerBookingId({ id: SEED.businessId }, { reference: victimBooking.reference })).toBeNull()
    expect((await customerAccountRows(SEED.businessId, attacker)).map((r) => r.id)).not.toContain(victimBooking.id)

    // Signed in as the victim: it is
    mocks.booker = sms(victimPhone)
    expect(await customerBookingId({ id: SEED.businessId }, { reference: victimBooking.reference })).toBe(victimBooking.id)
  })

  it('finds the same customer again by what they proved', async () => {
    const phone = `+1556${String(stamp).slice(-7)}`
    const first = await customerFor(sms(phone), null)
    expect(await customerFor(sms(phone), null)).toBe(first)
    expect((await findCustomerByBooker(admin, SEED.businessId, sms(phone)))!.id).toBe(first)
    // A typed phone finds no one
    const typed = await customerFor(email(`identity.typed.${stamp}@example.com`), `+1557${String(stamp).slice(-7)}`)
    expect(await findCustomerByBooker(admin, SEED.businessId, sms(`+1557${String(stamp).slice(-7)}`))).toBeNull()
    expect((await findCustomerByBooker(admin, SEED.businessId, email(`identity.typed.${stamp}@example.com`)))!.id).toBe(typed)
  })

  it('keeps one customer per verified phone', async () => {
    const phone = `+1558${String(stamp).slice(-7)}`
    await customerFor(sms(phone), null)
    const { error } = await admin.from('customers').insert({ business_id: SEED.businessId, name: 'Dup', phone, phone_verified_at: new Date().toISOString() })
    expect(error?.code).toBe('23505')
  })
})
