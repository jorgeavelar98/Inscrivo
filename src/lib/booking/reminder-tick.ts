import 'server-only'
import type { Json } from '@/lib/db/types'
import { drainClaimed, tickDeadline } from '@/lib/cron'
import { deliverEmail, queueEmails, type EmailJob } from '@/lib/email/outbox'
import { getEntitlements } from '@/lib/entitlements'
import { createAdminClient } from '@/lib/supabase/admin'
import { bookingSettingsSchema } from './settings'
import { bookingEmailJob, buildBookingEmail } from './email-jobs'
import { dueReminder, nextReminderAt, reminderOccurrence, scheduledAt, type ReminderBooking } from './reminders'
import type { AuditEntry, BookingStatus } from './status'

/**
 * The tick's reminder step. It works only on bookings whose next reminder is due now, or that
 * changed since it last looked (booking_reminders, migration 20261215235700_reminder_schedule:
 * the database marks a booking whenever its time, status or confirmation, or its business's
 * reminder times or status, change). For each one it claims, it asks the rules (dueReminder),
 * queues what is due in the email outbox under a key per booking, reminder time and start time,
 * and writes when to look next (nextReminderAt). So its work grows with reminders due and
 * bookings changed, never with every booking coming up.
 *
 * Runs that repeat or overlap are safe: a claim leases its rows, a key already queued is left
 * alone, and the next time is written only for the booking as it was read (a booking changed
 * meanwhile stays due). A run cut short leaves its leased rows for a later tick. What it queues
 * is sent at once until the deadline; the rest goes out with the emails step. Templates check
 * again when building, so a reminder for a booking canceled or moved since is dropped.
 */

/** Bookings per claim (their ids go in one query) */
const PAGE = 100
const REMINDER_HOURS = bookingSettingsSchema.shape.reminderHoursBefore

export interface ReminderTickResult {
  /** Bookings looked at: their next reminder was due, or they changed */
  checked: number
  /** Reminders this run queued */
  queued: number
  /** Sent by this run */
  sent: number
}

interface Claimed {
  booking_id: string
  revision: number
}

interface Row {
  id: string
  business_id: string
  status: string
  starts_at: string | null
  created_at: string
  confirmed_at: string | null
  audit: unknown
  businesses: { status: string; plan: string; entitlements: unknown; booking_settings: unknown; business_billing: { locked_at: string | null } | { locked_at: string | null }[] | null } | null
}

interface Next {
  booking_id: string
  revision: number
  due_at: string | null
}

export async function queueDueReminders(opts: { now?: Date; deadline?: Date } = {}): Promise<ReminderTickResult> {
  const now = opts.now ?? new Date()
  const deadline = opts.deadline ?? tickDeadline()
  const db = createAdminClient()
  const result: ReminderTickResult = { checked: 0, queued: 0, sent: 0 }
  const queued: string[] = []

  result.checked = await drainClaimed<Claimed>({
    deadline,
    page: PAGE,
    claim: async (limit) => {
      const { data, error } = await db.rpc('claim_due_reminders', { p_now: now.toISOString(), p_limit: limit })
      if (error) throw new Error(`claim reminders: ${error.message}`)
      return (data ?? []) as Claimed[]
    },
    work: async (claimed) => {
      const { jobs, next } = await planReminders(db, claimed, now)
      // Queued before the next time is written: a run cut short in between looks again after the
      // lease, and finds the key already queued
      queued.push(...(await queueEmails(jobs)))
      const { error } = await db.rpc('schedule_reminders', { p: next as unknown as Json })
      if (error) throw new Error(`schedule reminders: ${error.message}`)
    },
  })

  result.queued = queued.length
  for (const key of queued) {
    if (Date.now() >= deadline.getTime()) break
    if ((await deliverEmail(key, buildBookingEmail)) === 'sent') result.sent++
  }
  return result
}

/** What is due now for the claimed bookings, and when to look at each next */
async function planReminders(db: ReturnType<typeof createAdminClient>, claimed: readonly Claimed[], now: Date): Promise<{ jobs: EmailJob[]; next: Next[] }> {
  const { data, error } = await db
    .from('bookings')
    .select('id, business_id, status, starts_at, created_at, confirmed_at, audit, businesses!inner(status, plan, entitlements, booking_settings, business_billing(locked_at))')
    .in('id', claimed.map((c) => c.booking_id))
  if (error) throw new Error(`load reminder bookings: ${error.message}`)
  const rows = new Map(((data ?? []) as unknown as Row[]).map((r) => [r.id, r]))
  const hoursByBusiness = new Map<string, number[]>()
  const jobs: EmailJob[] = []
  const next: Next[] = []

  for (const { booking_id, revision } of claimed) {
    const row = rows.get(booking_id)
    let dueAt: Date | null = null
    if (row?.starts_at) {
      let hours = hoursByBusiness.get(row.business_id)
      if (!hours) {
        // A business's own reminder times; a stored value the schema refuses gets the default
        const raw = (row.businesses?.booking_settings as { reminderHoursBefore?: unknown } | null)?.reminderHoursBefore
        hours = REMINDER_HOURS.catch([24]).parse(raw)
        hoursByBusiness.set(row.business_id, hours)
      }
      const booking: ReminderBooking = {
        status: row.status as BookingStatus,
        startsAt: row.starts_at,
        scheduledAt: scheduledAt(row.created_at, (row.audit ?? []) as AuditEntry[]),
        confirmedAt: row.confirmed_at,
      }
      // A suspended or locked (unpaid subscription) business, or one whose plan or override takes
      // booking away, sends nothing, but its bookings still move on to their next time (they are
      // marked again once it is back: a trigger on each)
      const biz = row.businesses
      const billing = biz?.business_billing
      const locked = (Array.isArray(billing) ? billing[0]?.locked_at : billing?.locked_at) != null
      const bookingOn = biz ? getEntitlements(biz.plan, biz.entitlements).booking : false
      const due = biz?.status === 'suspended' || locked || !bookingOn ? null : dueReminder(booking, hours, now)
      if (due) jobs.push(bookingEmailJob(row.business_id, row.id, due.kind, { occurrence: reminderOccurrence(due, row.starts_at), params: { hours: due.hours, startsAt: row.starts_at } }))
      dueAt = nextReminderAt(booking, hours, now)
    }
    next.push({ booking_id, revision, due_at: dueAt?.toISOString() ?? null })
  }
  return { jobs, next }
}
