import { env } from '@/lib/env'
import { cronAuthorized, tickDeadline } from '@/lib/cron'
import { runPaymentTick } from '@/lib/payments/tick'
import { stripeErrorSummary } from '@/lib/payments/stripe'
import { deliverDueEmails } from '@/lib/email/outbox'
import { buildBookingEmail } from '@/lib/booking/email-jobs'
import { queueDueReminders } from '@/lib/booking/reminder-tick'

/**
 * The scheduled tick (vercel.json `schedules.tick`, every 5 minutes): expires stale payment
 * holds and reconciles card payments (src/lib/payments/tick.ts), sends the booking emails still
 * due (src/lib/email/outbox.ts), and queues the reminders now due (src/lib/booking/reminder-tick.ts).
 * Each step runs on its own, so one failing never stops the others. The route is public, so it answers only to
 * `Authorization: Bearer <CRON_SECRET>`, which Vercel sends to scheduled path targets; without
 * CRON_SECRET set it refuses everything.
 */
export async function GET(request: Request) {
  if (!cronAuthorized(request.headers.get('authorization'), env.cronSecret())) {
    return Response.json({ error: 'unauthorized' }, { status: 401 })
  }
  // One deadline for every step: none starts work past it, so the run ends inside the function limit
  const deadline = tickDeadline()
  const [payments, emails, reminders] = await Promise.all([
    step('payments', () => runPaymentTick(new Date(), { deadline })),
    step('emails', () => deliverDueEmails(buildBookingEmail, { deadline })),
    step('reminders', () => queueDueReminders({ deadline })),
  ])
  const ok = payments.ok && emails.ok && reminders.ok
  return Response.json({ ok, payments: payments.result, emails: emails.result, reminders: reminders.result }, { status: ok ? 200 : 500 })
}

async function step<T>(name: string, run: () => Promise<T>): Promise<{ ok: true; result: T } | { ok: false; result: null }> {
  try {
    return { ok: true, result: await run() }
  } catch (error) {
    console.error(`[cron/tick] ${name} failed:`, stripeErrorSummary(error))
    return { ok: false, result: null }
  }
}
