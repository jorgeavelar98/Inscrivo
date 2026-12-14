/**
 * Booking emails, ported from Preordy's email-templates.ts: pure builders from booking facts to
 * { subject, content } for renderEmail (business-branded layout). Sending, idempotency and
 * recipients live in notify.ts. Snapshot-tested in emails.test.ts.
 */
import type { EmailContent } from '@/lib/email/render'
import type { Messages } from '@/lib/i18n/messages'
import { fmt } from '@/lib/i18n/locale'
import { formatMoney } from '@/lib/money'
import { formatDateTime, formatTime } from '@/lib/time'
import { METHOD_LABELS, type ManualMethod } from './settings'
import type { DepositCollection } from './plan'
import type { BookingStatus } from './status'
import { totalLabel } from './present'
import { answerFiles, type AnswerSnapshot } from './intake'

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
  deposit: { cents: number; collection: DepositCollection; methods: { method: ManualMethod; handle: string; instructions: string }[] }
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
    ]
  }
  if (f.deposit.collection === 'later') return [fmt(m.bookingEmail.depositLater, { amount, business: f.business.name })]
  return []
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
  return {
    subject: fmt(subject, vars),
    content: {
      lang: locale,
      preheader: fmt(body, vars),
      heading,
      paragraphs: [fmt(body, vars), ...deposit],
      details: details(m, f, locale),
      ...(f.manageUrl ? { cta: { label: f.order ? o.viewOrder : e.viewBooking, url: f.manageUrl } } : {}),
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
  if (kind === 'confirmed' || kind === 'updated') paragraphs.push(...depositParagraphs(m, f, locale))
  const view = f.order ? o.viewOrder : e.viewBooking
  const again = f.order ? o.orderAgain : e.bookAgain
  const cta = kind === 'confirmed' || kind === 'ready' || kind === 'updated' ? (f.manageUrl ? { label: view, url: f.manageUrl } : undefined) : opts.bookUrl ? { label: again, url: opts.bookUrl } : undefined
  return {
    subject: fmt(copy[0], vars),
    content: { lang: locale, preheader: paragraphs[0], heading: copy[1], paragraphs, details: details(m, f, locale), ...(cta ? { cta } : {}), note: contactLine(m, f), footer: footer(m, f) },
  }
}
