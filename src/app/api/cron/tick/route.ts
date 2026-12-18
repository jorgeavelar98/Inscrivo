import { env } from '@/lib/env'
import { cronAuthorized, tickDeadline } from '@/lib/cron'
import { runPaymentTick } from '@/lib/payments/tick'
import { stripeErrorSummary } from '@/lib/payments/stripe'
import { deliverDueEmails } from '@/lib/email/outbox'
import { buildBookingEmail } from '@/lib/booking/email-jobs'
import { queueDueReminders } from '@/lib/booking/reminder-tick'
import { reconcileDomains } from '@/lib/domains/tick'
import { runBillingTick } from '@/lib/billing/tick'

/**
 * The scheduled tick (vercel.json `schedules.tick`, every 5 minutes): expires stale payment
 * holds and reconciles card payments (src/lib/payments/tick.ts), sends the booking emails still
 * due (src/lib/email/outbox.ts), queues the reminders now due (src/lib/booking/reminder-tick.ts),
 * finishes domain checks and removals the dashboard started (src/lib/domains/tick.ts), and
 * locks the businesses whose payment lapsed and re-reads subscriptions (src/lib/billing/tick.ts).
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
  const now = new Date()
  const [payments, emails, reminders, domains, billing] = await Promise.all([
    step('payments', () => runPaymentTick(now, { deadline })),
    step('emails', () => deliverDueEmails(buildBookingEmail, { deadline })),
    step('reminders', () => queueDueReminders({ deadline })),
    step('domains', () => reconcileDomains(now, { deadline })),
    step('billing', () => runBillingTick(now, { deadline })),
  ])
  const ok = payments.ok && emails.ok && reminders.ok && domains.ok && billing.ok
  return Response.json(
    { ok, payments: payments.result, emails: emails.result, reminders: reminders.result, domains: domains.result, billing: billing.result },
    { status: ok ? 200 : 500 },
  )
}

async function step<T>(name: string, run: () => Promise<T>): Promise<{ ok: true; result: T } | { ok: false; result: null }> {
  try {
    return { ok: true, result: await run() }
  } catch (error) {
    console.error(`[cron/tick] ${name} failed:`, stripeErrorSummary(error))
    return { ok: false, result: null }
  }
}
