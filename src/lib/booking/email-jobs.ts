import 'server-only'
import { appUrl, tenantUrl } from '@/lib/brand'
import type { Json } from '@/lib/db/types'
import { messages } from '@/lib/i18n/messages'
import type { Locale } from '@/lib/i18n/locale'
import type { Messages } from '@/lib/i18n/messages'
import { mediaUrl } from '@/lib/media'
import { renderEmail } from '@/lib/email/render'
import type { OutgoingEmail } from '@/lib/email/send'
import { deliverEmail, queueEmails, type Delivery, type EmailBuilder, type EmailJob, type OutboxRow } from '@/lib/email/outbox'
import type { Business } from '@/lib/businesses/model'
import { createAdminClient } from '@/lib/supabase/admin'
import { customerCanceledEmail, customerPlacedEmail, customerRescheduledEmail, ownerCustomerRescheduledEmail, ownerPendingReminderEmail, reminderEmail, depositPaidEmail, ownerCustomerCanceledEmail, ownerDepositPaidEmail, ownerDisputeEmail, ownerNewBookingEmail, refundEmail, statusEmail, type BuiltEmail, type CustomerCancelFacts, type StatusEmailKind } from './emails'
import { bookingFacts, dashboardUrl, ownerAddress } from './facts'
import { getBooking, type DashboardBooking } from './dashboard'
import { loadBusiness } from '@/lib/businesses/load'
import { ACTIVE_STATUSES, UPCOMING_STATUSES } from './status'
import { disputeOpen } from '@/lib/payments/summary'
import { customerActionsFor } from './manage'
import { customerRules } from './customer'
import { buildBillingEmail, isBillingKind } from '@/lib/billing/email-jobs'

/**
 * Every booking email, as a job for the outbox (src/lib/email/outbox.ts): its kind and key, and
 * the template that builds it from the booking as it is when it goes out (on the first try or a
 * retry hours later). Each template first checks that the email is still true, so a retry never
 * tells the customer something that stopped being so: a status email only while the booking has
 * that status, "placed" emails only while it is upcoming, a refund email only for a refund that
 * went through. Kinds and keys are the ones notification_log always had, so nothing sent before
 * is sent again. The language is read the same way, never carried by a trigger: the customer's
 * emails in the one they booked in (customers.locale), the owner's in the business's.
 */

/** In memory, for the first try only: the customer's own manage token, so no new link is issued (never stored) */
export interface EmailHints {
  token?: string | null
}

type Params = Record<string, Json | undefined>

/** The idempotency key of one booking email (notification_log) */
export function emailKey(kind: string, bookingId: string, occurrence?: number | string): string {
  return `${kind}:${bookingId}${occurrence ? `:${occurrence}` : ''}`
}

export function bookingEmailJob(businessId: string, bookingId: string, kind: string, opts: { occurrence?: number | string; params?: Params } = {}): EmailJob {
  return { businessId, bookingId, kind, key: emailKey(kind, bookingId, opts.occurrence), params: opts.params ?? {} }
}

/**
 * Queues the jobs, then sends each at once (the tick sends what doesn't go out now). Queueing
 * throws on a database failure; sending never does. Returns how each went, by key.
 */
export async function sendBookingEmails(jobs: readonly EmailJob[], hints?: EmailHints): Promise<Map<string, Delivery>> {
  await queueEmails(jobs)
  const results = new Map<string, Delivery>()
  for (const job of jobs) results.set(job.key, await deliverEmail(job.key, buildBookingEmail, hints))
  return results
}

interface Draft {
  to: string | null | undefined
  email: BuiltEmail
  replyTo?: string | null
}

/** The language an email is written in, with its copy */
interface Reader {
  m: Messages
  locale: Locale
}

interface TemplateContext {
  business: Business
  booking: DashboardBooking
  params: Params
  hints: EmailHints | undefined
  /** Emails to the customer: the language they booked in (customers.locale), else the business's */
  customer: Reader
  /** Emails to the business: its own language */
  owner: Reader
}

type Template = (ctx: TemplateContext) => Promise<Draft | null>

const upcoming = (b: DashboardBooking) => UPCOMING_STATUSES.includes(b.status) && (!b.endsAt || new Date(b.endsAt) > new Date())
/** "Deposit received" is news only while the deposit is still held for a booking that still stands (not refunded, canceled or declined since) */
const depositHeld = (b: DashboardBooking) => b.payment.depositStatus === 'paid' && ACTIVE_STATUSES.includes(b.status)
const bookUrl = (business: Business, order: boolean) => tenantUrl(business.slug, order ? '/order' : '/book')
const str = (v: Json | undefined) => (typeof v === 'string' ? v : null)
const num = (v: Json | undefined) => (typeof v === 'number' ? v : 0)
const REFUND_RESULTS = ['sent', 'refund_failed', 'refund_too_large'] as const

/** What the customer's cancel did, from its params (cancelMyBooking) */
function cancelFacts(params: Params): CustomerCancelFacts {
  const refund = REFUND_RESULTS.find((r) => r === params.refund) ?? null
  return {
    withdraw: params.withdraw === true,
    late: params.late === true,
    refundCents: num(params.refundCents),
    refund,
    keptCardCents: num(params.keptCardCents),
    keptByHandCents: num(params.keptByHandCents),
  }
}

/** Still upcoming at the time the email was queued for (a move's new time, a reminder's start) */
const atScheduledTime = (c: TemplateContext) => upcoming(c.booking) && !!c.booking.startsAt && new Date(c.booking.startsAt).getTime() === new Date(str(c.params.startsAt) ?? 0).getTime()
const movedTo = atScheduledTime

const customerFacts = (c: TemplateContext) => bookingFacts(c.business, c.booking, { token: c.hints?.token })
const ownerFacts = (c: TemplateContext) => bookingFacts(c.business, c.booking, { withLink: false })

const TEMPLATES: Record<string, Template> = {
  async customer_placed(c) {
    if (!upcoming(c.booking) || !c.booking.customer.email) return null
    return { to: c.booking.customer.email, email: customerPlacedEmail(c.customer.m, c.customer.locale, await customerFacts(c)), replyTo: c.business.contact.email }
  },
  async owner_new_booking(c) {
    if (!upcoming(c.booking)) return null
    const f = await ownerFacts(c)
    return { to: ownerAddress(c.business), email: ownerNewBookingEmail(c.owner.m, c.owner.locale, f, dashboardUrl(c.business, f)), replyTo: f.customer.email }
  },
  async customer_deposit_paid(c) {
    if (!depositHeld(c.booking) || !c.booking.customer.email) return null
    const f = await customerFacts(c)
    return { to: c.booking.customer.email, email: depositPaidEmail(c.customer.m, c.customer.locale, f, num(c.params.amountCents)), replyTo: c.business.contact.email }
  },
  async owner_deposit_paid(c) {
    if (!depositHeld(c.booking)) return null
    const f = await ownerFacts(c)
    return { to: ownerAddress(c.business), email: ownerDepositPaidEmail(c.owner.m, c.owner.locale, f, num(c.params.amountCents), dashboardUrl(c.business, f)), replyTo: f.customer.email }
  },
  async customer_refund(c) {
    const refundId = str(c.params.refundId)
    if (!refundId || !c.booking.customer.email) return null
    const admin = createAdminClient()
    const { data: refund, error } = await admin.from('payments').select('amount_cents, kind, status, refund_of').eq('id', refundId).maybeSingle()
    if (error) throw new Error(`load refund: ${error.message}`)
    if (!refund || refund.kind !== 'refund' || refund.status !== 'succeeded' || !refund.refund_of) return null
    const { data: deposit, error: depositError } = await admin.from('payments').select('unapplied_reason').eq('id', refund.refund_of).maybeSingle()
    if (depositError) throw new Error(`load deposit: ${depositError.message}`)
    const f = await customerFacts(c)
    const email = refundEmail(c.customer.m, c.customer.locale, f, refund.amount_cents, { returned: deposit?.unapplied_reason ?? null, bookUrl: bookUrl(c.business, Boolean(f.order)) })
    return { to: c.booking.customer.email, email, replyTo: c.business.contact.email }
  },
  // The customer canceled (or withdrew a request) themselves: only while it is still canceled
  async customer_canceled_self(c) {
    if (c.booking.status !== 'canceled' || !c.booking.customer.email) return null
    const f = await customerFacts(c)
    const email = customerCanceledEmail(c.customer.m, c.customer.locale, f, cancelFacts(c.params), { bookUrl: bookUrl(c.business, Boolean(f.order)) })
    return { to: c.booking.customer.email, email, replyTo: c.business.contact.email }
  },
  async owner_customer_canceled(c) {
    if (c.booking.status !== 'canceled') return null
    const f = await ownerFacts(c)
    return { to: ownerAddress(c.business), email: ownerCustomerCanceledEmail(c.owner.m, c.owner.locale, f, cancelFacts(c.params), dashboardUrl(c.business, f)), replyTo: f.customer.email }
  },
  // The customer moved their appointment: only while it's still upcoming at that new time
  async customer_rescheduled(c) {
    if (!movedTo(c) || !c.booking.customer.email) return null
    const email = customerRescheduledEmail(c.customer.m, c.customer.locale, await customerFacts(c), str(c.params.fromStartsAt) ?? c.booking.startsAt ?? '')
    return { to: c.booking.customer.email, email, replyTo: c.business.contact.email }
  },
  async owner_customer_rescheduled(c) {
    if (!movedTo(c)) return null
    const f = await ownerFacts(c)
    return { to: ownerAddress(c.business), email: ownerCustomerRescheduledEmail(c.owner.m, c.owner.locale, f, str(c.params.fromStartsAt) ?? f.startsAt, dashboardUrl(c.business, f)), replyTo: f.customer.email }
  },
  // Before the visit or pickup (reminder-tick.ts): only while it's still on, at the time the key was for
  async reminder(c) {
    if (!['confirmed', 'ready'].includes(c.booking.status) || !atScheduledTime(c) || !c.booking.customer.email) return null
    // A new link, recorded as the reminder's (the customer's own token never travels with a tick)
    const f = await bookingFacts(c.business, c.booking, { purpose: 'reminder' })
    const actions = customerActionsFor(
      { status: c.booking.status, type: c.booking.type, startsAt: c.booking.startsAt, payment: c.booking.payment, card: null },
      customerRules(c.business),
    )
    const email = reminderEmail(c.customer.m, c.customer.locale, f, { canChange: actions.cancel.ok || actions.reschedule.ok })
    return { to: c.booking.customer.email, email, replyTo: c.business.contact.email }
  },
  // A request still unanswered before it starts: the business, to confirm or decline it
  async owner_pending(c) {
    if (c.booking.status !== 'pending' || !atScheduledTime(c)) return null
    const f = await ownerFacts(c)
    return { to: ownerAddress(c.business), email: ownerPendingReminderEmail(c.owner.m, c.owner.locale, f, num(c.params.hours), dashboardUrl(c.business, f)), replyTo: f.customer.email }
  },
  async owner_dispute(c) {
    // As Stripe last reported it: settled before the alert went out (the business already
    // accepted it, say) is nothing to warn about, and the amount and due date are the current ones
    const { data: dispute, error } = await createAdminClient().from('payment_disputes').select('status, amount_cents, due_by').eq('stripe_dispute_id', str(c.params.disputeId) ?? '').maybeSingle()
    if (error) throw new Error(`load dispute: ${error.message}`)
    if (dispute && !disputeOpen(dispute.status)) return null
    const f = await ownerFacts(c)
    const url = appUrl(`/${c.business.slug}/payments/history?filter=disputes`)
    const email = ownerDisputeEmail(c.owner.m, c.owner.locale, f, dispute?.amount_cents ?? num(c.params.amountCents), dispute ? dispute.due_by : str(c.params.dueBy), url)
    return { to: ownerAddress(c.business), email }
  },
}

/** The customer's email for a status change: only while the booking still has the status it announces */
function statusTemplate(kind: StatusEmailKind): Template {
  return async (c) => {
    if (c.booking.status !== str(c.params.status) || !c.booking.customer.email) return null
    // Good news about a time that has passed is no news
    if ((kind === 'confirmed' || kind === 'ready' || kind === 'updated') && !upcoming(c.booking)) return null
    const f = await customerFacts(c)
    const email = statusEmail(c.customer.m, c.customer.locale, f, kind, { message: str(c.params.message), bookUrl: bookUrl(c.business, Boolean(f.order)) })
    return { to: c.booking.customer.email, email, replyTo: c.business.contact.email }
  }
}

const STATUS_KINDS: readonly StatusEmailKind[] = ['confirmed', 'ready', 'updated', 'declined', 'canceled']

function templateFor(kind: string): Template | null {
  if (kind.startsWith('status_')) {
    const status = kind.slice('status_'.length) as StatusEmailKind
    return STATUS_KINDS.includes(status) ? statusTemplate(status) : null
  }
  return TEMPLATES[kind] ?? null
}

/** The outbox's builder for booking emails: the email as it should go out now, or null when it no longer applies. */
export const buildBookingEmail: EmailBuilder<EmailHints> = async (row: OutboxRow, hints) => {
  // The outbox has one builder: emails about a business's own subscription share its table (src/lib/billing/email-jobs.ts)
  if (isBillingKind(row.kind)) return buildBillingEmail(row, undefined)
  const template = templateFor(row.kind)
  if (!template || !row.booking_id) return null
  const business = await loadBusiness(row.business_id)
  if (!business) return null
  const booking = await loadBooking(business.id, row.booking_id)
  if (!booking) return null
  const reader = (locale: Locale): Reader => ({ m: messages[locale], locale })
  const draft = await template({
    business,
    booking,
    params: (row.params ?? {}) as Params,
    hints,
    customer: reader(booking.customer.locale ?? business.locale),
    owner: reader(business.locale),
  })
  if (!draft?.to) return null
  return render(business, draft.to, draft.email, draft.replyTo)
}

// The booking is read again when it seems gone, so a failed read retries instead of dropping the
// email. The business is read whatever its status or plan (loadBusiness): an email about money
// that moved, or a change already made, still goes out after a suspension or a plan change.

async function loadBooking(businessId: string, id: string): Promise<DashboardBooking | null> {
  const admin = createAdminClient()
  const booking = await getBooking(admin, businessId, id)
  if (booking) return booking
  const { data, error } = await admin.from('bookings').select('id').eq('id', id).maybeSingle()
  if (error || data) throw new Error(`read booking ${id}: ${error?.message ?? 'failed'}`)
  return null
}

function render(business: Business, to: string, email: BuiltEmail, replyTo?: string | null): OutgoingEmail {
  const { html, text } = renderEmail({ name: business.name, logoUrl: mediaUrl(business.brand.logo), color: business.brand.palette.primary }, email.content)
  return { to, subject: email.subject, html, text, businessName: business.name, replyTo: replyTo ?? undefined }
}
