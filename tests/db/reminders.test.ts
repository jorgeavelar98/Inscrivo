import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { SEED, adminClient, changeBookingSettings } from './local'
import type { Json } from '@/lib/db/types'

/**
 * The tick's reminder step (src/lib/booking/reminder-tick.ts) against the local stack: a reminder
 * goes out once however many ticks ask, at the same time or one after another; a request still
 * unanswered reminds the business instead; a booking moved after its reminder was queued drops
 * the old one and gets its own; the customer reads it in their language. Sending is stubbed.
 * Uses dates in 2033 (the tick is run "then") and cleans up.
 */
type Sent = { to: string; subject: string; text: string }
const mocks = vi.hoisted(() => ({ send: vi.fn<(email: Sent) => Promise<{ sent: boolean; permanent?: boolean }>>(async () => ({ sent: true })) }))
vi.mock('@/lib/supabase/admin', async () => {
  const { adminClient: local } = await import('./local')
  return { createAdminClient: () => local() }
})
vi.mock('@/lib/email/send', () => ({ sendEmail: mocks.send }))
vi.mock('@/lib/payments/deposit', () => ({ cardAcceptanceCached: async () => ({ hold: false, later: false }) }))

const { queueDueReminders } = await import('@/lib/booking/reminder-tick')
const { deliverDueEmails } = await import('@/lib/email/outbox')
const { buildBookingEmail } = await import('@/lib/booking/email-jobs')

const admin = adminClient()
const created: string[] = []
let staffId = ''
let customerId = ''
let customerEmail = ''

async function book(startIso: string, status: 'confirmed' | 'pending') {
  const start = new Date(startIso)
  const reference = `RM${Math.random().toString(36).slice(2, 7).toUpperCase()}`
  const { data: id, error } = await admin.rpc('create_booking', {
    p: {
      business_id: SEED.businessId, reference, type: 'appointment', status, customer_id: customerId, staff_id: staffId,
      starts_at: start.toISOString(), ends_at: new Date(start.getTime() + 3_600_000).toISOString(), local_date: startIso.slice(0, 10),
      buffer_after_min: 0, audit: [], items_snapshot: [{ itemId: null, name: 'Reminder Manicure', quantity: 1, options: [], notes: null }],
    } as unknown as Json,
  })
  if (error) throw new Error(error.message)
  created.push(id as string)
  return { id: id as string, reference }
}

const hoursBefore = (iso: string, h: number) => new Date(new Date(iso).getTime() - h * 3_600_000)
const log = async (bookingId: string) => (await admin.from('notification_log').select('kind, idempotency_key, sent_at').eq('booking_id', bookingId).order('created_at')).data ?? []
const schedule = async (bookingId: string) => (await admin.from('booking_reminders').select('due_at, revision').eq('booking_id', bookingId).single()).data!
const sentAbout = (reference: string) => mocks.send.mock.calls.map((c) => c[0]).filter((e) => e.text.includes(reference))

beforeAll(async () => {
  const { data: staff } = await admin.from('staff').select('id').eq('business_id', SEED.businessId).order('sort').limit(1).single()
  staffId = staff!.id
  customerEmail = `reminders.test.${Date.now()}@example.com`
  const { data: c, error } = await admin.from('customers').insert({ business_id: SEED.businessId, name: 'Rita Test', email: customerEmail, locale: 'es' }).select('id').single()
  if (error) throw error
  customerId = c.id
  // Emails other test files left due are not this file's to send
  await admin.from('notification_log').update({ given_up_at: new Date().toISOString(), error: 'test cleanup' }).is('sent_at', null).is('given_up_at', null)
})

beforeEach(() => {
  mocks.send.mockReset()
  mocks.send.mockImplementation(async () => ({ sent: true }))
})

afterAll(async () => {
  if (created.length) await admin.from('bookings').delete().in('id', created)
  await admin.from('customers').delete().eq('id', customerId)
})

describe('reminders from the tick', () => {
  it('reminds the customer once, in their language, however many ticks ask', async () => {
    const start = '2033-03-07T18:00:00.000Z'
    const { id, reference } = await book(start, 'confirmed')
    const now = hoursBefore(start, 23)
    await Promise.all([queueDueReminders({ now }), queueDueReminders({ now })])
    await queueDueReminders({ now: hoursBefore(start, 22) })
    expect(await log(id)).toEqual([{ kind: 'reminder', idempotency_key: `reminder:${id}:24h:${new Date(start).getTime()}`, sent_at: expect.any(String) }])
    const sent = sentAbout(reference)
    expect(sent).toHaveLength(1)
    expect(sent[0].to).toBe(customerEmail)
    expect(sent[0].subject).toMatch(/^Recordatorio: Test Nails/)
    // Not yet due a day and a half before
    const later = await book('2033-03-14T18:00:00.000Z', 'confirmed')
    await queueDueReminders({ now: hoursBefore('2033-03-14T18:00:00.000Z', 36) })
    expect(await log(later.id)).toEqual([])
  })

  it('sends nothing while an operator has booking off for the business, and reminds once it is back on', async () => {
    const start = '2033-03-21T18:00:00.000Z'
    const { id, reference } = await book(start, 'confirmed')
    const set = async (booking: boolean | null) => {
      const { error } = await admin.rpc('operator_update_business', { p_business: SEED.businessId, p_patch: { entitlements: { booking } }, p_actor: 'reminders-test@example.com' })
      if (error) throw new Error(error.message)
    }
    try {
      await set(false)
      await queueDueReminders({ now: hoursBefore(start, 23) })
      expect(await log(id)).toEqual([])
      const looked = await schedule(id)
      // Back on: the trigger marks the booking due again, so the next tick looks at it under the new rule
      await set(null)
      expect((await schedule(id)).revision).toBeGreaterThan(looked.revision)
    } finally {
      await set(null)
      await admin.from('platform_activity').delete().eq('actor_email', 'reminders-test@example.com')
    }
    await queueDueReminders({ now: hoursBefore(start, 22) })
    expect((await log(id)).map((r) => r.kind)).toEqual(['reminder'])
    expect(sentAbout(reference)).toHaveLength(1)
  })

  it('reminds the business of a request it hasn’t answered, not the customer', async () => {
    const start = '2033-03-08T18:00:00.000Z'
    const { id, reference } = await book(start, 'pending')
    await queueDueReminders({ now: hoursBefore(start, 20) })
    expect((await log(id)).map((r) => r.kind)).toEqual(['owner_pending'])
    const sent = sentAbout(reference)
    expect(sent).toHaveLength(1)
    expect(sent[0].to).not.toBe(customerEmail)
    expect(sent[0].subject).toBe('Waiting for your answer: Rita Test, Tue, Mar 8, 10:00 AM')
  })

  it('drops a reminder for a time the booking moved from, and reminds of the new one', async () => {
    const start = '2033-03-09T18:00:00.000Z'
    const { id, reference } = await book(start, 'confirmed')
    // The email service is down when the reminder is queued: it waits for the next try
    mocks.send.mockImplementation(async () => ({ sent: false }))
    await queueDueReminders({ now: hoursBefore(start, 23) })
    expect(await log(id)).toEqual([expect.objectContaining({ kind: 'reminder', sent_at: null })])
    // Meanwhile the customer moves it two days later
    const moved = '2033-03-11T18:00:00.000Z'
    const { data: v } = await admin.from('bookings').select('version').eq('id', id).single()
    const { error } = await admin.rpc('reschedule_booking', {
      p_booking_id: id, p_expected_version: v!.version, p_staff_id: staffId, p_starts_at: moved, p_ends_at: '2033-03-11T19:00:00.000Z',
      p_local_date: '2033-03-11', p_buffer_min: 0, p_audit: { at: new Date().toISOString(), actor: 'customer', action: 'rescheduled' } as unknown as Json,
    })
    expect(error).toBeNull()
    // The service is back; only what is sent from now on counts
    mocks.send.mockClear()
    mocks.send.mockImplementation(async () => ({ sent: true }))
    await admin.from('notification_log').update({ next_attempt_at: new Date(Date.now() - 1000).toISOString() }).eq('booking_id', id)
    await deliverDueEmails(buildBookingEmail)
    // The old one was for a time that no longer holds
    expect(sentAbout(reference)).toEqual([])
    await queueDueReminders({ now: hoursBefore(moved, 23) })
    const keys = (await log(id)).map((r) => r.idempotency_key)
    expect(keys).toEqual([`reminder:${id}:24h:${new Date(start).getTime()}`, `reminder:${id}:24h:${new Date(moved).getTime()}`])
    expect(sentAbout(reference)).toHaveLength(1)
  })

  it('sends nothing for a booking canceled since it was queued', async () => {
    const start = '2033-03-10T18:00:00.000Z'
    const { id, reference } = await book(start, 'confirmed')
    mocks.send.mockImplementation(async () => ({ sent: false }))
    await queueDueReminders({ now: hoursBefore(start, 23) })
    await admin.from('bookings').update({ status: 'canceled' }).eq('id', id)
    // The service is back; only what is sent from now on counts
    mocks.send.mockClear()
    mocks.send.mockImplementation(async () => ({ sent: true }))
    await admin.from('notification_log').update({ next_attempt_at: new Date(Date.now() - 1000).toISOString() }).eq('booking_id', id)
    await deliverDueEmails(buildBookingEmail)
    expect(sentAbout(reference)).toEqual([])
  })
})

describe('the reminder schedule', () => {
  it('marks a booking when it is placed, and looks again only when its next reminder is due', async () => {
    const start = '2033-04-04T18:00:00.000Z'
    const { id } = await book(start, 'confirmed')
    const placed = await schedule(id)
    expect(new Date(placed.due_at!).getTime()).toBeLessThanOrEqual(Date.now())

    // Three days ahead with reminders 48h and 24h before: nothing due yet, look again at 48h
    const restore = await changeBookingSettings(SEED.businessId, (s) => ({ ...s, reminderHoursBefore: [48, 24] }))
    try {
      const first = await queueDueReminders({ now: hoursBefore(start, 72) })
      expect(first.checked).toBeGreaterThanOrEqual(1)
      expect(new Date((await schedule(id)).due_at!).getTime()).toBe(hoursBefore(start, 48).getTime())
      // Nothing changed and nothing due: a second run claims nothing and queues nothing
      expect(await queueDueReminders({ now: hoursBefore(start, 71) })).toEqual({ checked: 0, queued: 0, sent: 0 })

      const at48 = await queueDueReminders({ now: hoursBefore(start, 47) })
      expect(at48.queued).toBeGreaterThanOrEqual(1)
      expect((await log(id)).map((r) => r.idempotency_key)).toEqual([`reminder:${id}:48h:${new Date(start).getTime()}`])
      const at24 = await queueDueReminders({ now: hoursBefore(start, 23) })
      expect(at24.queued).toBeGreaterThanOrEqual(1)
      // None left
      expect((await schedule(id)).due_at).toBeNull()
    } finally {
      await restore()
    }
  })

  it('marks a business’s upcoming bookings when its reminder times change', async () => {
    const start = '2033-04-05T18:00:00.000Z'
    const { id } = await book(start, 'confirmed')
    await queueDueReminders({ now: hoursBefore(start, 72) })
    const before = await schedule(id)
    const restore = await changeBookingSettings(SEED.businessId, (s) => ({ ...s, reminderHoursBefore: [2] }))
    try {
      const after = await schedule(id)
      expect(after.revision).toBe(before.revision + 1)
      expect(new Date(after.due_at!).getTime()).toBeLessThanOrEqual(Date.now())
    } finally {
      await restore()
    }
  })

  it('keeps a booking that changed during a run due, instead of writing what the run read', async () => {
    const start = '2033-04-06T18:00:00.000Z'
    const { id } = await book(start, 'confirmed')
    const { data: claimed } = await admin.rpc('claim_due_reminders', { p_now: new Date().toISOString(), p_limit: 1000 })
    const mine = (claimed ?? []).find((c) => c.booking_id === id)!
    expect(mine).toBeTruthy()
    // Canceled while the run works on it
    await admin.from('bookings').update({ status: 'canceled' }).eq('id', id)
    const { data: written } = await admin.rpc('schedule_reminders', { p: [{ booking_id: id, revision: mine.revision, due_at: hoursBefore(start, 24).toISOString() }] as unknown as Json })
    expect(written).toBe(0)
    const now = await schedule(id)
    expect(now.revision).toBe(mine.revision + 1)
    expect(new Date(now.due_at!).getTime()).toBeLessThanOrEqual(Date.now())
  })

  it('leaves other columns’ updates alone', async () => {
    const { id } = await book('2033-04-07T18:00:00.000Z', 'confirmed')
    const before = await schedule(id)
    await admin.from('bookings').update({ internal_notes: 'no reminder change' }).eq('id', id)
    expect(await schedule(id)).toEqual(before)
  })
})
