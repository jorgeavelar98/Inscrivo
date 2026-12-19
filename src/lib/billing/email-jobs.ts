import 'server-only'
import { appUrl, marketingUrl, PLATFORM } from '@/lib/brand'
import type { Json } from '@/lib/db/types'
import { fmt } from '@/lib/i18n/locale'
import { messages } from '@/lib/i18n/messages'
import { loadBusiness } from '@/lib/businesses/load'
import type { Business } from '@/lib/businesses/model'
import { renderEmail } from '@/lib/email/render'
import { deliverEmail, queueEmails, type EmailBuilder, type EmailJob, type OutboxRow } from '@/lib/email/outbox'
import type { OutgoingEmail } from '@/lib/email/send'
import { allOperatorEmails } from '@/lib/platform/operators'
import { effectiveAlertRecipients } from '@/lib/platform/switches'
import { getPlatformSettingsNow } from '@/lib/platform/settings'
import { createAdminClient } from '@/lib/supabase/admin'
import { isOwnerKind, type BillingEmailKind, type BillingEmailRequest } from './announce'
import { currentSubscription, extraBillingSubscriptions, lapseCause, unlockCause, type UnlockReason } from './current'
import { loadBillingContext, type LoadedBilling, type StoredSubscription } from './data'
import { canSubscribe } from './state'
import { DAY_MS, effectiveLockoutDays, type LapseState } from './lapse'
import { billingBanner } from './lock'
import type { LapseReason } from './statuses'

export { isBillingKind, type BillingEmailRequest } from './announce'

/**
 * What the outbox sends about a business's subscription (src/lib/email/outbox.ts: queued under an
 * idempotency key, sent at once, retried by the tick), built from the business as it is when the
 * email goes out and dropped when it is no longer true (a "locked" email for an account paid since).
 * To the business's owners, in its language: the operator's link to their plan, a lockout
 * countdown (a failed payment, a trial ended without a card, an ended subscription), locked,
 * unlocked, ending. To the operators (OPERATOR_EMAILS, English): a new subscription, a countdown,
 * a second subscription. Their rows share notification_log with booking emails,
 * and the booking builder hands these kinds over (`isBillingKind`).
 *
 * Which emails are asked for is `billingEmailsFor` (announce.ts), from the business's current
 * state. Whether one is still true when it goes out is each template below, and TEMPLATES is an
 * exhaustive map over the kinds, so a new kind cannot be added without saying when it is true.
 */
type Params = Record<string, Json | undefined>
const str = (v: Json | undefined) => (typeof v === 'string' ? v : null)

/** The business's owners' addresses (its account holders), else the address its bookings notify */
async function ownerAddresses(business: Business): Promise<string[]> {
  const admin = createAdminClient()
  const { data, error } = await admin.from('business_members').select('user_id').eq('business_id', business.id).eq('role', 'owner').eq('status', 'active')
  if (error) throw new Error(`owners: ${error.message}`)
  const emails: string[] = []
  for (const { user_id } of data ?? []) {
    // A lookup that fails fails the whole email: the announce is retried with the row, so no owner
    // is left out, and the fallback below never stands in for owners it couldn't read
    const { data: user, error: lookup } = await admin.auth.admin.getUserById(user_id)
    if (lookup) throw new Error(`owner ${user_id}: ${lookup.message}`)
    if (user.user?.email) emails.push(user.user.email)
  }
  const fallback = business.bookingSettings.notifyOwnerEmail ?? business.contact.email
  return emails.length ? emails : fallback ? [fallback] : []
}

/** Who gets the operator alerts now: the list set in /ops, else every operator (src/lib/platform/switches.ts) */
export async function operatorAddresses(): Promise<string[]> {
  const [settings, operators] = await Promise.all([getPlatformSettingsNow(), allOperatorEmails()])
  return effectiveAlertRecipients(settings.alertEmails, operators)
}

/** Queues the email for each address it goes to and sends each at once. Throws if the database refuses to queue. */
export async function sendBillingEmails(business: Business, requests: readonly BillingEmailRequest[]): Promise<void> {
  const jobs: EmailJob[] = []
  for (const r of requests) {
    const addresses = isOwnerKind(r.kind) ? await ownerAddresses(business) : await operatorAddresses()
    for (const to of addresses) jobs.push({ businessId: business.id, bookingId: null, kind: r.kind, key: `${r.kind}:${business.id}:${r.occurrence}:${to.toLowerCase()}`, params: { ...r.params, to } })
  }
  await queueEmails(jobs)
  for (const job of jobs) await deliverEmail(job.key, buildBillingEmail)
}

const planUrl = (business: Business) => appUrl(`/${business.slug}/settings/plan`)

/** What a template is given: the business now, the email's own params, and what the lapse clock says */
interface BillingContext {
  to: string
  business: Business
  params: Params
  /** The lockout clock as it stands now — the same one the owner's dashboard banner shows */
  lapse: LapseState
  /** The business's offer and subscriptions in the billing mode (loadBillingContext) — read once, only if asked for */
  billing: () => Promise<LoadedBilling>
  /** Its subscriptions, current first (from `billing`) */
  subscriptions: () => Promise<StoredSubscription[]>
}

type BillingTemplate = (c: BillingContext) => Promise<OutgoingEmail | null>

export const buildBillingEmail: EmailBuilder<unknown> = async (row: OutboxRow) => {
  const params = (row.params ?? {}) as Params
  const to = str(params.to)
  if (!to) return null
  const business = await loadBusiness(row.business_id)
  if (!business) return null
  const template = TEMPLATES[row.kind as BillingEmailKind]
  if (!template) return null

  // Fresh, like every billing decision: whether the email is still true is checked in the mode the
  // announce used, even right after a switch made by hand (the cached copy can be minutes old)
  const settings = await getPlatformSettingsNow()
  const lapse = billingBanner(
    { state: business.billing.state, lapseAt: business.billing.lapseAt, lockedAt: business.billing.lockedAt },
    effectiveLockoutDays(business.billing, settings.lockoutDays),
    new Date(),
  )
  let loaded: Promise<LoadedBilling> | null = null
  const billing = () => (loaded ??= loadBillingContext(createAdminClient(), business, settings.billingLivemode))
  const subscriptions = async () => (await billing()).subscriptions
  return template({ to, business, params, lapse, billing, subscriptions })
}

/** An owner email: the business's language, its branded layout, a link to Settings → Plan */
function owner(c: BillingContext, pick: (m: typeof messages.en.billingEmail, time: string) => { subject: string; heading: string; paragraphs: string[]; pay?: boolean; cta?: string }): OutgoingEmail {
  const m = messages[c.business.locale].billingEmail
  const time = c.lapse.kind === 'warning' ? (c.lapse.daysLeft === 1 ? m.oneDay : fmt(m.manyDays, { days: String(c.lapse.daysLeft) })) : ''
  const picked = pick(m, time)
  const cta = { label: picked.cta ?? (picked.pay ? m.payCta : m.cta), url: planUrl(c.business) }
  const { html, text } = renderEmail({ name: PLATFORM.name }, { heading: picked.heading, paragraphs: picked.paragraphs, cta, lang: c.business.locale })
  return { to: c.to, subject: picked.subject, html, text, businessName: PLATFORM.name }
}

/** Why the business's countdown runs now (lapseCause), or null when none runs: what a countdown email must still match */
async function lapseNow(c: BillingContext) {
  return lapseCause(c.business.billing.lapseAt, await c.subscriptions())
}

const plural = (n: number) => `${n} day${n === 1 ? '' : 's'}`

/** What the operator is told about a countdown, by its reason (English, like every operator email) */
const OPERATOR_LAPSE: Record<LapseReason, { subject: string; line: (name: string, sub: string, status: string) => string }> = {
  payment_failed: { subject: 'Payment failed', line: (name, sub, status) => `${name}'s subscription ${sub} is ${status || 'overdue'}: its payment failed.` },
  trial_ended: { subject: 'Trial ended without a card', line: (name, sub) => `${name}'s trial ended with no card on file, so Stripe paused subscription ${sub}.` },
  ended: { subject: 'Subscription ended', line: (name, sub) => `${name}'s subscription ${sub || '(none on file)'} has ended.` },
}

/** An operator email: English, whatever the business's own language, with a link to the console */
function operator(c: BillingContext, subject: string, paragraphs: string[]): OutgoingEmail {
  const { html, text } = renderEmail({ name: PLATFORM.name }, { heading: subject, paragraphs, cta: { label: 'Open the console', url: marketingUrl('/ops') }, lang: 'en' })
  return { to: c.to, subject: `[${PLATFORM.name}] ${subject}`, html, text, businessName: PLATFORM.name }
}

/**
 * Every kind, and when it is still true. Exhaustive over BillingEmailKind on purpose: an email
 * whose truth nobody stated cannot be added, the way refundOutcome makes every refund result say
 * what it means.
 */
const TEMPLATES: Record<BillingEmailKind, BillingTemplate> = {
  // Only while the owner can take it: the rule behind Subscribe and the operator's "Email owner
  // the link" (canSubscribe), so the link is never sent for nothing, nor dropped when it holds
  async billing_offer(c) {
    if (!canSubscribe((await c.billing()).context)) return null
    return owner(c, (m) => ({ subject: m.offerSubject, heading: m.offerHeading, paragraphs: [fmt(m.offerBody, { business: c.business.name })] }))
  },
  // Only while the countdown still runs, unlocked, for the reason it was asked for (a "payment
  // failed" queued, then the subscription canceled: the "ended" one goes instead)
  async billing_lapsing(c) {
    const lapse = await lapseNow(c)
    if (c.lapse.kind !== 'warning' || !lapse || lapse.reason !== str(c.params.reason)) return null
    return owner(c, (m, time) => {
      const copy: Record<LapseReason, (typeof m.lapse)[LapseReason]> = m.lapse
      const l = copy[lapse.reason]
      return { subject: l.subject, heading: l.heading, paragraphs: [fmt(l.body, { business: c.business.name }), fmt(l.warn, { time })], cta: l.cta }
    })
  },
  async billing_locked(c) {
    if (c.lapse.kind !== 'locked') return null
    return owner(c, (m) => ({ subject: m.lockedSubject, heading: m.lockedHeading, paragraphs: [fmt(m.lockedBody, { business: c.business.name })], pay: true }))
  },
  // Only while nothing is owed again since, and for the reason it was lifted: "payment received"
  // only after a payment (unlockCause), never for a lock the operator waived
  async billing_unlocked(c) {
    if (c.business.billing.lockedAt || c.business.billing.lapseAt) return null
    const reason = unlockCause(await c.subscriptions())
    if (reason !== str(c.params.reason)) return null
    return owner(c, (m) => {
      const copy: Record<UnlockReason, (typeof m.unlock)[UnlockReason]> = m.unlock
      const u = copy[reason]
      return { subject: u.subject, heading: u.heading, paragraphs: [fmt(u.body, { business: c.business.name })] }
    })
  },
  // Only while the subscription still ends on the date it announced
  async billing_ending(c) {
    const endsAt = str(c.params.endsAt)
    const sub = (await c.subscriptions()).find((s) => s.id === str(c.params.subscription))
    if (!endsAt || !sub?.cancelAt || sub.status === 'canceled' || new Date(sub.cancelAt).getTime() !== new Date(endsAt).getTime()) return null
    const date = new Intl.DateTimeFormat(c.business.locale, { dateStyle: 'long', timeZone: c.business.timezone }).format(new Date(endsAt))
    return owner(c, (m) => ({ subject: fmt(m.endingSubject, { date }), heading: m.endingHeading, paragraphs: [fmt(m.endingBody, { business: c.business.name, date })] }))
  },
  // Only while that subscription is still on file: a checkout undone before the tick saw it says nothing
  async operator_subscribed(c) {
    const id = str(c.params.subscription)
    const sub = (await c.subscriptions()).find((s) => s.id === id)
    if (!sub) return null
    return operator(c, `New subscription: ${c.business.name}`, [`${c.business.name} subscribed (${str(c.params.plan) ?? 'plan unknown'}). Subscription ${sub.id}, ${sub.status}.`])
  },
  // Only while the countdown still runs for the reason it was asked for (locked or not: the
  // operator wants to know either way)
  async operator_lapsing(c) {
    const lapse = await lapseNow(c)
    if (!lapse || lapse.reason !== str(c.params.reason)) return null
    const since = Math.max(0, Math.ceil((Date.now() - new Date(c.business.billing.lapseAt!).getTime()) / DAY_MS))
    const copy = OPERATOR_LAPSE[lapse.reason]
    const when = c.lapse.kind === 'warning' ? `It locks in ${plural(c.lapse.daysLeft)} unless it is paid.` : c.lapse.kind === 'locked' ? 'It is locked.' : ''
    return operator(c, `${copy.subject}: ${c.business.name}`, [
      `${copy.line(c.business.name, lapse.subscription?.id ?? '', lapse.subscription?.status ?? '')} The countdown started ${plural(since)} ago.${when ? ` ${when}` : ''}`,
    ])
  },
  // Only while there is still more than one subscription that bills
  async operator_duplicate(c) {
    const subs = await c.subscriptions()
    const extras = extraBillingSubscriptions(subs)
    if (!extras.length) return null
    const current = currentSubscription(subs)
    return operator(c, `Second subscription: ${c.business.name}`, [
      `${c.business.name} now has more than one subscription. The first one stays the one on file (${current?.id ?? 'unknown'}). The others, ${extras.map((e) => e.id).join(', ')}, change nothing: cancel or refund them in Stripe.`,
    ])
  },
}
