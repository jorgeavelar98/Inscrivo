/**
 * Booking emails, ported from Preordy's email-templates.ts: pure builders from booking facts to
 * { subject, content } for renderEmail (business-branded layout). Sending, idempotency and
 * recipients live in notify.ts. Snapshot-tested in emails.test.ts.
 */
import type { EmailContent } from '@/lib/email/render'
import type { Business } from '@/lib/businesses/model'
import type { Messages } from '@/lib/i18n/messages'
import { fmt } from '@/lib/i18n/locale'
import { formatMoney } from '@/lib/money'
import { formatDateTime, formatTime } from '@/lib/time'
import { METHOD_LABELS, type ManualMethod } from './settings'
import type { DepositCollection } from './plan'
import type { BookingStatus } from './status'
import { totalLabel } from './present'
import { answerFiles, type AnswerSnapshot } from './intake'
import { returnedKind } from '@/lib/payments/unapplied'
import type { DashboardBooking } from './dashboard'
import type { PricingSnapshot } from './pricing'

export interface EmailAnswer {
  label: string
  value: string
  files?: number
}

/** An answer as the owner email shows it; `label` overrides the question (orders prefix the item). */
export function emailAnswer(a: AnswerSnapshot, label = a.label): EmailAnswer {
  const files = answerFiles(a).length
  return files ? { label, value: '', files } : { label, value: a.value }
}

/** What the emails say about the deposit (built by emailDeposit, deposit-facts.ts) */
export interface EmailDeposit {
  cents: number
  /** card: paid by card. manual / later: still owed. */
  collection: DepositCollection
  methods: { method: ManualMethod; handle: string; instructions: string }[]
  /** Set when the customer can pay what is owed by card on the booking's pay page */
  payUrl: string | null
}

export interface BookingEmailFacts {
  platformName: string
  business: { name: string; phone: string | null; timezone: string }
  customer: { name: string; email: string | null; phone: string | null }
  reference: string
  status: BookingStatus
  startsAt: string
  serviceName: string
  options: string[]
  staffName: string | null
  totalCents: number
  isEstimate: boolean
  deposit: EmailDeposit
  notes: string | null
  /** Text answers, and file answers by count (the files open from the dashboard) */
  answers: EmailAnswer[]
  manageUrl: string | null
  /** Pickup orders: what was ordered and the window's end (startsAt is its start) */
  order?: {
    lines: { name: string; quantity: number; options: string[] }[]
    endsAt: string
    /** Set once the business fixed the price of an estimate */
    finalPrice?: { note: string | null } | null
  }
}

export interface BuiltEmail {
  subject: string
  content: EmailContent
}

function when(f: BookingEmailFacts, locale: string): string {
  return formatDateTime(f.startsAt, f.business.timezone, locale)
}

function service(f: BookingEmailFacts): string {
  return f.options.length ? `${f.serviceName} (${f.options.join(', ')})` : f.serviceName
}

/** "Sat, Mar 13, 10:00 AM – 12:00 PM" */
function pickupWindow(f: BookingEmailFacts, locale: string): string {
  return f.order ? `${when(f, locale)} – ${formatTime(f.order.endsAt, f.business.timezone, locale)}` : when(f, locale)
}

/** "2 × Cupcakes (Vanilla)", one per line */
function orderItems(f: BookingEmailFacts): string[] {
  return (f.order?.lines ?? []).map((l) => `${l.quantity} × ${l.name}${l.options.length ? ` (${l.options.join(', ')})` : ''}`)
}

function details(m: Messages, f: BookingEmailFacts, locale: string): EmailContent['details'] {
  const e = m.bookingEmail
  if (f.order) {
    const o = m.orderEmail
    return [
      { label: o.items, value: orderItems(f).join('\n') },
      { label: o.pickup, value: pickupWindow(f, locale) },
      { label: f.isEstimate ? e.estimate : e.total, value: totalLabel(f, m, locale) },
      // An estimate's deposit is only known with the final price
      ...(f.deposit.cents > 0 && !f.isEstimate ? [{ label: e.deposit, value: formatMoney(f.deposit.cents, locale) }] : []),
      { label: o.reference, value: f.reference },
    ]
  }
  return [
    { label: e.service, value: service(f) },
    { label: e.when, value: when(f, locale) },
    ...(f.staffName ? [{ label: e.with, value: f.staffName }] : []),
    { label: f.isEstimate ? e.estimate : e.total, value: totalLabel(f, m, locale) },
    ...(f.deposit.cents > 0 ? [{ label: e.deposit, value: formatMoney(f.deposit.cents, locale) }] : []),
    { label: e.reference, value: f.reference },
  ]
}

function depositParagraphs(m: Messages, f: BookingEmailFacts, locale: string): string[] {
  const amount = formatMoney(f.deposit.cents, locale)
  if (f.deposit.cents <= 0) return []
  if (f.deposit.collection === 'manual') {
    return [
      // A confirmed order still owes its deposit; it isn't what confirms it
      fmt(f.order ? (f.status === 'confirmed' ? m.orderEmail.depositDue : m.orderEmail.depositManual) : m.bookingEmail.depositManual, { amount }),
      ...f.deposit.methods.map((d) => [fmt(m.bookingEmail.method, { method: METHOD_LABELS[d.method], handle: d.handle || '' }).replace(/:\s*$/, ''), d.instructions].filter(Boolean).join('. ')),
      ...(f.deposit.payUrl ? [m.paymentEmail.depositOrCard] : []),
    ]
  }
  if (f.deposit.collection === 'later') {
    return [f.deposit.payUrl ? fmt(m.paymentEmail.depositPayByCard, { amount }) : fmt(m.bookingEmail.depositLater, { amount, business: f.business.name })]
  }
  // Placed emails of a card hold go out once the deposit is paid
  if (f.deposit.collection === 'card') return [fmt(m.paymentEmail.depositPaidCard, { amount })]
  return []
}

/**
 * The customer's button: pay the deposit by card when the email asks for it, otherwise their
 * booking's page (when the email has its link).
 */
function customerCta(m: Messages, f: BookingEmailFacts, locale: string, askingDeposit: boolean): EmailContent['cta'] | undefined {
  if (askingDeposit && f.deposit.payUrl && f.deposit.cents > 0) return { label: fmt(m.paymentEmail.payDepositCta, { amount: formatMoney(f.deposit.cents, locale) }), url: f.deposit.payUrl }
  return f.manageUrl ? { label: f.order ? m.orderEmail.viewOrder : m.bookingEmail.viewBooking, url: f.manageUrl } : undefined
}

function contactLine(m: Messages, f: BookingEmailFacts): string {
  return fmt(m.bookingEmail.contactLine, { business: f.business.name, phone: f.business.phone ? fmt(m.bookingEmail.contactPhone, { phone: f.business.phone }) : '' })
}

function footer(m: Messages, f: BookingEmailFacts): string {
  return fmt(m.bookingEmail.footer, { platform: f.platformName, business: f.business.name })
}

/** To the customer, right after booking: confirmed, or a request waiting for the business. */
export function customerPlacedEmail(m: Messages, locale: string, f: BookingEmailFacts): BuiltEmail {
  const e = m.bookingEmail
  const o = m.orderEmail
  const confirmed = f.status === 'confirmed'
  const vars = { business: f.business.name, when: when(f, locale), name: f.customer.name, window: pickupWindow(f, locale) }
  const [subject, heading, body] = f.order
    ? [confirmed ? o.confirmedSubject : o.requestedSubject, confirmed ? o.confirmedHeading : o.requestedHeading, confirmed ? o.confirmedBody : f.isEstimate ? o.estimateBody : o.requestedBody]
    : [confirmed ? e.confirmedSubject : e.requestedSubject, confirmed ? e.confirmedHeading : e.requestedHeading, confirmed ? e.confirmedBody : e.requestedBody]
  // An estimate's deposit is asked for with the final price, not now
  const deposit = f.order && f.isEstimate ? [] : depositParagraphs(m, f, locale)
  const cta = customerCta(m, f, locale, deposit.length > 0)
  return {
    subject: fmt(subject, vars),
    content: {
      lang: locale,
      preheader: fmt(body, vars),
      heading,
      paragraphs: [fmt(body, vars), ...deposit],
      details: details(m, f, locale),
      ...(cta ? { cta } : {}),
      note: contactLine(m, f),
      footer: footer(m, f),
    },
  }
}

/** To the business when a booking comes in. */
export function ownerNewBookingEmail(m: Messages, locale: string, f: BookingEmailFacts, dashboardUrl: string): BuiltEmail {
  const e = m.bookingEmail
  const o = m.orderEmail
  const pending = f.status !== 'confirmed'
  const contact = [f.customer.email, f.customer.phone].filter(Boolean).join(' · ')
  const vars = { name: f.customer.name, when: when(f, locale), contact, service: service(f), items: orderItems(f).join(', '), amount: formatMoney(f.deposit.cents, locale) }
  const paragraphs = [fmt(f.order ? o.ownerBody : e.ownerBody, vars)]
  if (f.order && f.isEstimate) paragraphs.push(o.ownerEstimate)
  if (f.deposit.cents > 0 && f.deposit.collection === 'manual') paragraphs.push(fmt(e.ownerDepositManual, vars))
  if (f.deposit.cents > 0 && f.deposit.collection === 'later' && !(f.order && f.isEstimate)) paragraphs.push(fmt(e.ownerDepositLater, vars))
  if (f.deposit.cents > 0 && f.deposit.collection === 'card') paragraphs.push(fmt(m.paymentEmail.ownerDepositCard, vars))
  if (f.notes) paragraphs.push(fmt(e.ownerNotes, { notes: f.notes }))
  for (const a of f.answers) {
    const value = a.files ? fmt(a.files === 1 ? e.ownerFileOne : e.ownerFiles, { n: a.files }) : a.value
    paragraphs.push(fmt(e.ownerAnswers, { label: a.label, value }))
  }
  const subject = f.order ? (pending ? o.ownerPendingSubject : o.ownerNewSubject) : pending ? e.ownerPendingSubject : e.ownerNewSubject
  return {
    subject: fmt(subject, vars),
    content: {
      lang: locale,
      preheader: paragraphs[0],
      heading: f.order ? (pending ? o.ownerPendingHeading : o.ownerNewHeading) : pending ? e.ownerPendingHeading : e.ownerNewHeading,
      paragraphs,
      details: details(m, f, locale),
      cta: { label: f.order ? o.ownerOpen : e.ownerOpen, url: dashboardUrl },
      footer: footer(m, f),
    },
  }
}

/** `ready` and `updated` (the business changed the price) are for orders */
export type StatusEmailKind = 'confirmed' | 'ready' | 'updated' | 'declined' | 'canceled'

/** To the customer when the business confirms, marks ready (orders), declines or cancels. */
export function statusEmail(m: Messages, locale: string, f: BookingEmailFacts, kind: StatusEmailKind, opts: { message?: string | null; bookUrl?: string | null } = {}): BuiltEmail {
  const e = m.bookingEmail
  const o = m.orderEmail
  const vars = { business: f.business.name, when: when(f, locale), name: f.customer.name, window: pickupWindow(f, locale) }
  const copy = f.order
    ? {
        confirmed: [o.statusConfirmedSubject, o.statusConfirmedHeading, o.statusConfirmedBody],
        ready: [o.statusReadySubject, o.statusReadyHeading, o.statusReadyBody],
        updated: [o.statusUpdatedSubject, o.statusUpdatedHeading, o.statusUpdatedBody],
        declined: [o.statusDeclinedSubject, o.statusDeclinedHeading, o.statusDeclinedBody],
        canceled: [o.statusCanceledSubject, o.statusCanceledHeading, o.statusCanceledBody],
      }[kind]
    : {
        confirmed: [e.statusConfirmedSubject, e.statusConfirmedHeading, e.statusConfirmedBody],
        // Appointments are never "ready" or repriced; the confirmed wording is the closest
        ready: [e.statusConfirmedSubject, e.statusConfirmedHeading, e.statusConfirmedBody],
        updated: [e.statusConfirmedSubject, e.statusConfirmedHeading, e.statusConfirmedBody],
        declined: [e.statusDeclinedSubject, e.statusDeclinedHeading, e.statusDeclinedBody],
        canceled: [e.statusCanceledSubject, e.statusCanceledHeading, e.statusCanceledBody],
      }[kind]
  const paragraphs = [fmt(copy[2], vars)]
  if ((kind === 'confirmed' || kind === 'updated') && f.order?.finalPrice) {
    const amount = formatMoney(f.totalCents, locale)
    paragraphs.push(f.order.finalPrice.note ? fmt(o.finalPriceNote, { amount, note: f.order.finalPrice.note }) : fmt(o.finalPrice, { amount }))
  }
  if (opts.message) paragraphs.push(fmt(e.messageFrom, { business: f.business.name, message: opts.message }))
  const asksDeposit = kind === 'confirmed' || kind === 'updated'
  if (asksDeposit) paragraphs.push(...depositParagraphs(m, f, locale))
  const again = f.order ? o.orderAgain : e.bookAgain
  const cta = kind === 'confirmed' || kind === 'ready' || kind === 'updated' ? customerCta(m, f, locale, asksDeposit) : opts.bookUrl ? { label: again, url: opts.bookUrl } : undefined
  return {
    subject: fmt(copy[0], vars),
    content: { lang: locale, preheader: paragraphs[0], heading: copy[1], paragraphs, details: details(m, f, locale), ...(cta ? { cta } : {}), note: contactLine(m, f), footer: footer(m, f) },
  }
}

/** "your booking" / "your order" (customers) and "booking K7P2QX" / "order K7P2QX" (owners) */
function thing(m: Messages, f: BookingEmailFacts): string {
  return f.order ? m.paymentEmail.yourOrder : m.paymentEmail.yourBooking
}
function thingRef(m: Messages, f: BookingEmailFacts): string {
  return fmt(f.order ? m.paymentEmail.orderRef : m.paymentEmail.bookingRef, { reference: f.reference })
}

/** To the customer when a card deposit is paid after the booking was placed (pay later). */
export function depositPaidEmail(m: Messages, locale: string, f: BookingEmailFacts, amountCents: number): BuiltEmail {
  const p = m.paymentEmail
  const vars = { business: f.business.name, amount: formatMoney(amountCents, locale), thing: thing(m, f) }
  const body = fmt(p.paidBody, vars)
  const cta = customerCta(m, f, locale, false)
  return {
    subject: fmt(p.paidSubject, vars),
    content: {
      lang: locale,
      preheader: body,
      heading: p.paidHeading,
      paragraphs: [body],
      details: details(m, f, locale),
      ...(cta ? { cta } : {}),
      note: contactLine(m, f),
      footer: footer(m, f),
    },
  }
}

/** To the business when a card deposit is paid after the booking was placed. */
export function ownerDepositPaidEmail(m: Messages, locale: string, f: BookingEmailFacts, amountCents: number, dashboardUrl: string): BuiltEmail {
  const p = m.paymentEmail
  const vars = { name: f.customer.name, amount: formatMoney(amountCents, locale), thing: thingRef(m, f) }
  const body = fmt(p.ownerPaidBody, vars)
  return {
    subject: fmt(p.ownerPaidSubject, vars),
    content: { lang: locale, preheader: body, heading: p.ownerPaidHeading, paragraphs: [body], details: details(m, f, locale), cta: { label: f.order ? m.orderEmail.ownerOpen : m.bookingEmail.ownerOpen, url: dashboardUrl }, footer: footer(m, f) },
  }
}

/**
 * To the customer once a refund of their card deposit has gone through. `returned` is set when the
 * money couldn't be applied to the booking at all and went back in full: the reason it couldn't.
 */
export function refundEmail(m: Messages, locale: string, f: BookingEmailFacts, amountCents: number, opts: { returned?: string | null; bookUrl?: string | null } = {}): BuiltEmail {
  const p = m.paymentEmail
  const vars = { business: f.business.name, amount: formatMoney(amountCents, locale), thing: thing(m, f) }
  const returned = opts.returned ? returnedKind(opts.returned) : null
  const body = fmt(returned ? { paid_twice: p.returnedTwiceBody, not_held: p.returnedHoldBody, other: p.returnedOtherBody }[returned] : p.refundBody, vars)
  // A payment that never made it onto a booking invites booking again
  const again = returned && returned !== 'paid_twice' && opts.bookUrl ? { label: f.order ? m.orderEmail.orderAgain : m.bookingEmail.bookAgain, url: opts.bookUrl } : null
  const cta = again ?? customerCta(m, f, locale, false)
  return {
    subject: fmt(returned ? p.returnedSubject : p.refundSubject, vars),
    content: {
      lang: locale,
      preheader: body,
      heading: returned ? p.returnedHeading : p.refundHeading,
      paragraphs: [body, p.refundTiming],
      details: details(m, f, locale),
      ...(cta ? { cta } : {}),
      note: contactLine(m, f),
      footer: footer(m, f),
    },
  }
}

/** To the business when a customer disputes a card deposit with their bank. */
export function ownerDisputeEmail(m: Messages, locale: string, f: BookingEmailFacts, amountCents: number, dueBy: string | null, dashboardUrl: string): BuiltEmail {
  const p = m.paymentEmail
  const vars = { name: f.customer.name, amount: formatMoney(amountCents, locale), thing: thingRef(m, f) }
  const body = fmt(p.disputeBody, vars)
  const respond = dueBy ? fmt(p.disputeRespondBy, { due: formatDateTime(dueBy, f.business.timezone, locale) }) : p.disputeRespond
  return {
    subject: fmt(p.disputeSubject, vars),
    content: { lang: locale, preheader: body, heading: p.disputeHeading, paragraphs: [body, respond], details: details(m, f, locale), cta: { label: p.disputeOpen, url: dashboardUrl }, footer: footer(m, f) },
  }
}

// ── A customer's own changes, and reminders (Phase 6) ───────────────────────────────────────────

/** What a customer's cancel did, as both emails tell it (the cancel action's plan and refund) */
export interface CustomerCancelFacts {
  /** A request the business hadn't answered */
  withdraw: boolean
  /** After the window (the business allows it): nothing refunded automatically */
  late: boolean
  /** Card money asked back for the customer */
  refundCents: number
  /** How asking Stripe went: sent, or not (the business refunds it from the booking) */
  refund: 'sent' | 'refund_failed' | 'refund_too_large' | null
  /** Card deposit money the business keeps (by its rule, or a late cancel) */
  keptCardCents: number
  /** A deposit the business received by hand (Zelle, cash…): theirs to return */
  keptByHandCents: number
}

/** "Your booking" / "Tu reserva", to start a sentence */
function Thing(m: Messages, f: BookingEmailFacts): string {
  const t = thing(m, f)
  return t.charAt(0).toUpperCase() + t.slice(1)
}

function cancelVars(f: BookingEmailFacts, locale: string, m: Messages) {
  return { business: f.business.name, when: pickupWindow(f, locale), name: f.customer.name, thing: thing(m, f), Thing: Thing(m, f), ref: thingRef(m, f) }
}

/** To the customer once they canceled (or withdrew a request) themselves. */
export function customerCanceledEmail(m: Messages, locale: string, f: BookingEmailFacts, c: CustomerCancelFacts, opts: { bookUrl?: string | null } = {}): BuiltEmail {
  const e = m.changeEmail
  const vars = cancelVars(f, locale, m)
  const money = (cents: number) => ({ ...vars, amount: formatMoney(cents, locale) })
  const paragraphs = [fmt(c.withdraw ? e.withdrawnBody : e.canceledBody, vars)]
  if (c.refundCents > 0) paragraphs.push(fmt(c.refund === 'sent' ? e.refundComing : e.refundByBusiness, money(c.refundCents)))
  if (c.keptCardCents > 0) paragraphs.push(fmt(e.depositKept, money(c.keptCardCents)))
  if (c.keptByHandCents > 0) paragraphs.push(fmt(e.depositByHand, money(c.keptByHandCents)))
  const again = f.order ? m.orderEmail.orderAgain : m.bookingEmail.bookAgain
  return {
    subject: fmt(c.withdraw ? e.withdrawnSubject : e.canceledSubject, vars),
    content: {
      lang: locale,
      preheader: paragraphs[0],
      heading: fmt(c.withdraw ? e.withdrawnHeading : e.canceledHeading, vars),
      paragraphs,
      details: details(m, f, locale),
      ...(opts.bookUrl ? { cta: { label: again, url: opts.bookUrl } } : {}),
      note: contactLine(m, f),
      footer: footer(m, f),
    },
  }
}

/** To the business when a customer canceled (or withdrew a request) from their booking link. */
export function ownerCustomerCanceledEmail(m: Messages, locale: string, f: BookingEmailFacts, c: CustomerCancelFacts, dashboardUrl: string): BuiltEmail {
  const e = m.changeEmail
  const vars = cancelVars(f, locale, m)
  const money = (cents: number) => ({ ...vars, amount: formatMoney(cents, locale) })
  const paragraphs = [fmt(c.withdraw ? e.ownerWithdrawnBody : e.ownerCanceledBody, vars)]
  if (c.refundCents > 0) paragraphs.push(fmt(c.refund === 'sent' ? e.ownerRefundSent : e.ownerRefundFailed, money(c.refundCents)))
  if (c.keptCardCents > 0) paragraphs.push(fmt(c.late ? e.ownerDepositKeptLate : e.ownerDepositKept, money(c.keptCardCents)))
  if (c.keptByHandCents > 0) paragraphs.push(fmt(e.ownerDepositByHand, money(c.keptByHandCents)))
  return {
    subject: fmt(c.withdraw ? e.ownerWithdrawnSubject : e.ownerCanceledSubject, vars),
    content: {
      lang: locale,
      preheader: paragraphs[0],
      heading: c.withdraw ? e.ownerWithdrawnHeading : e.ownerCanceledHeading,
      paragraphs,
      details: details(m, f, locale),
      cta: { label: f.order ? m.orderEmail.ownerOpen : m.bookingEmail.ownerOpen, url: dashboardUrl },
      footer: footer(m, f),
    },
  }
}

/** To the customer once they moved their appointment: the new time, and the old one. */
export function customerRescheduledEmail(m: Messages, locale: string, f: BookingEmailFacts, fromStartsAt: string): BuiltEmail {
  const e = m.changeEmail
  const vars = { business: f.business.name, when: when(f, locale), from: formatDateTime(fromStartsAt, f.business.timezone, locale), Thing: Thing(m, f) }
  const body = fmt(e.rescheduledBody, vars)
  const cta = customerCta(m, f, locale, false)
  return {
    subject: fmt(e.rescheduledSubject, vars),
    content: { lang: locale, preheader: body, heading: e.rescheduledHeading, paragraphs: [body], details: details(m, f, locale), ...(cta ? { cta } : {}), note: contactLine(m, f), footer: footer(m, f) },
  }
}

/** To the business when a customer moved their appointment. */
export function ownerCustomerRescheduledEmail(m: Messages, locale: string, f: BookingEmailFacts, fromStartsAt: string, dashboardUrl: string): BuiltEmail {
  const e = m.changeEmail
  const vars = { name: f.customer.name, when: when(f, locale), from: formatDateTime(fromStartsAt, f.business.timezone, locale), ref: thingRef(m, f) }
  const body = fmt(e.ownerRescheduledBody, vars)
  return {
    subject: fmt(e.ownerRescheduledSubject, vars),
    content: { lang: locale, preheader: body, heading: e.ownerRescheduledHeading, paragraphs: [body], details: details(m, f, locale), cta: { label: m.bookingEmail.ownerOpen, url: dashboardUrl }, footer: footer(m, f) },
  }
}

/**
 * To the customer before a confirmed booking or a ready order. `canChange`: they can still cancel
 * or move it themselves (their booking's page has the buttons); otherwise they contact the business.
 */
export function reminderEmail(m: Messages, locale: string, f: BookingEmailFacts, opts: { canChange: boolean }): BuiltEmail {
  const e = m.changeEmail
  const vars = { business: f.business.name, when: when(f, locale), window: pickupWindow(f, locale) }
  const body = fmt(f.order ? e.orderReminderBody : e.reminderBody, vars)
  const deposit = depositParagraphs(m, f, locale).filter(() => f.deposit.collection !== 'card')
  const paragraphs = [body, ...deposit, ...(opts.canChange && f.manageUrl ? [f.order ? e.reminderChangeOrder : e.reminderChange] : [])]
  const cta = customerCta(m, f, locale, deposit.length > 0)
  return {
    subject: fmt(f.order ? e.orderReminderSubject : e.reminderSubject, vars),
    content: {
      lang: locale,
      preheader: body,
      heading: f.order ? e.orderReminderHeading : e.reminderHeading,
      paragraphs,
      details: details(m, f, locale),
      ...(cta ? { cta } : {}),
      note: contactLine(m, f),
      footer: footer(m, f),
    },
  }
}

/** To the business before a request it hasn't answered yet: confirm or decline it. */
export function ownerPendingReminderEmail(m: Messages, locale: string, f: BookingEmailFacts, hours: number, dashboardUrl: string): BuiltEmail {
  const e = m.changeEmail
  const vars = { name: f.customer.name, when: pickupWindow(f, locale), ref: thingRef(m, f), hours: fmt(hours === 1 ? e.hour : e.hours, { n: hours }) }
  const body = fmt(e.ownerPendingBody, vars)
  return {
    subject: fmt(e.ownerPendingSubject, vars),
    content: {
      lang: locale,
      preheader: body,
      heading: e.ownerPendingHeading,
      paragraphs: [body],
      details: details(m, f, locale),
      cta: { label: f.order ? m.orderEmail.ownerOpen : m.bookingEmail.ownerOpen, url: dashboardUrl },
      footer: footer(m, f),
    },
  }
}

/**
 * A booking or order as its emails describe it, from the dashboard's row. `overrides` carry what
 * an action has just changed (a status, a final price) and what the caller worked out: the
 * deposit (emailDeposit), the booking's link, and the provider's name (null when the business
 * has a single provider, who isn't named anywhere).
 */
export function bookingEmailFacts(
  business: Pick<Business, 'name' | 'contact' | 'timezone'>,
  booking: DashboardBooking,
  overrides: {
    platformName: string
    deposit: EmailDeposit
    manageUrl: string | null
    staffName: string | null
    status?: BookingStatus
    pricing?: { totalCents: number; isEstimate: boolean; adjustment: PricingSnapshot['adjustment'] | null }
  },
): BookingEmailFacts {
  const order = booking.type === 'preorder'
  const price = overrides.pricing ?? booking
  return {
    platformName: overrides.platformName,
    business: { name: business.name, phone: business.contact.phone, timezone: business.timezone },
    customer: booking.customer,
    reference: booking.reference,
    status: overrides.status ?? booking.status,
    startsAt: booking.startsAt,
    serviceName: order ? booking.lines.map((l) => l.name).join(', ') : booking.serviceName,
    options: order ? [] : booking.options,
    staffName: order ? null : overrides.staffName,
    totalCents: price.totalCents,
    isEstimate: price.isEstimate,
    deposit: overrides.deposit,
    notes: booking.notes,
    answers: booking.answers.map((a) => (order ? emailAnswer(a, `${booking.lines[a.line ?? 0]?.name ?? ''} · ${a.label}`) : emailAnswer(a))),
    manageUrl: overrides.manageUrl,
    ...(order
      ? { order: { lines: booking.lines.map((l) => ({ name: l.name, quantity: l.quantity, options: l.options })), endsAt: booking.endsAt, finalPrice: price.adjustment ? { note: price.adjustment.note } : null } }
      : {}),
  }
}
