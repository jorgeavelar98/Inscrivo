/**
 * Booking emails, ported from Preordy's email-templates.ts: pure builders from booking facts to
 * { subject, content } for renderEmail (business-branded layout). Sending, idempotency and
 * recipients live in notify.ts. Snapshot-tested in emails.test.ts.
 */
import type { EmailContent } from '@/lib/email/render'
import type { Messages } from '@/lib/i18n/messages'
import { fmt } from '@/lib/i18n/locale'
import { formatMoney } from '@/lib/money'
import { formatDateTime } from '@/lib/time'
import { METHOD_LABELS, type ManualMethod } from './settings'
import type { DepositCollection } from './plan'
import type { BookingStatus } from './status'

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
  answers: { label: string; value: string }[]
  manageUrl: string | null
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

function details(m: Messages, f: BookingEmailFacts, locale: string): EmailContent['details'] {
  const e = m.bookingEmail
  return [
    { label: e.service, value: service(f) },
    { label: e.when, value: when(f, locale) },
    ...(f.staffName ? [{ label: e.with, value: f.staffName }] : []),
    { label: f.isEstimate ? e.estimate : e.total, value: formatMoney(f.totalCents, locale) },
    ...(f.deposit.cents > 0 ? [{ label: e.deposit, value: formatMoney(f.deposit.cents, locale) }] : []),
    { label: e.reference, value: f.reference },
  ]
}

function depositParagraphs(m: Messages, f: BookingEmailFacts, locale: string): string[] {
  const amount = formatMoney(f.deposit.cents, locale)
  if (f.deposit.cents <= 0) return []
  if (f.deposit.collection === 'manual') {
    return [
      fmt(m.bookingEmail.depositManual, { amount }),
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
  const confirmed = f.status === 'confirmed'
  const vars = { business: f.business.name, when: when(f, locale), name: f.customer.name }
  return {
    subject: fmt(confirmed ? e.confirmedSubject : e.requestedSubject, vars),
    content: {
      lang: locale,
      preheader: fmt(confirmed ? e.confirmedBody : e.requestedBody, vars),
      heading: confirmed ? e.confirmedHeading : e.requestedHeading,
      paragraphs: [fmt(confirmed ? e.confirmedBody : e.requestedBody, vars), ...depositParagraphs(m, f, locale)],
      details: details(m, f, locale),
      ...(f.manageUrl ? { cta: { label: e.viewBooking, url: f.manageUrl } } : {}),
      note: contactLine(m, f),
      footer: footer(m, f),
    },
  }
}

/** To the business when a booking comes in. */
export function ownerNewBookingEmail(m: Messages, locale: string, f: BookingEmailFacts, dashboardUrl: string): BuiltEmail {
  const e = m.bookingEmail
  const pending = f.status !== 'confirmed'
  const contact = [f.customer.email, f.customer.phone].filter(Boolean).join(' · ')
  const vars = { name: f.customer.name, when: when(f, locale), contact, service: service(f), amount: formatMoney(f.deposit.cents, locale) }
  const paragraphs = [fmt(e.ownerBody, vars)]
  if (f.deposit.cents > 0 && f.deposit.collection === 'manual') paragraphs.push(fmt(e.ownerDepositManual, vars))
  if (f.deposit.cents > 0 && f.deposit.collection === 'later') paragraphs.push(fmt(e.ownerDepositLater, vars))
  if (f.notes) paragraphs.push(fmt(e.ownerNotes, { notes: f.notes }))
  for (const a of f.answers) paragraphs.push(fmt(e.ownerAnswers, a))
  return {
    subject: fmt(pending ? e.ownerPendingSubject : e.ownerNewSubject, vars),
    content: {
      lang: locale,
      preheader: fmt(e.ownerBody, vars),
      heading: pending ? e.ownerPendingHeading : e.ownerNewHeading,
      paragraphs,
      details: details(m, f, locale),
      cta: { label: e.ownerOpen, url: dashboardUrl },
      footer: footer(m, f),
    },
  }
}

export type StatusEmailKind = 'confirmed' | 'declined' | 'canceled'

/** To the customer when the business confirms, declines or cancels. */
export function statusEmail(m: Messages, locale: string, f: BookingEmailFacts, kind: StatusEmailKind, opts: { message?: string | null; bookUrl?: string | null } = {}): BuiltEmail {
  const e = m.bookingEmail
  const vars = { business: f.business.name, when: when(f, locale), name: f.customer.name }
  const copy = {
    confirmed: [e.statusConfirmedSubject, e.statusConfirmedHeading, e.statusConfirmedBody],
    declined: [e.statusDeclinedSubject, e.statusDeclinedHeading, e.statusDeclinedBody],
    canceled: [e.statusCanceledSubject, e.statusCanceledHeading, e.statusCanceledBody],
  }[kind]
  const paragraphs = [fmt(copy[2], vars)]
  if (opts.message) paragraphs.push(fmt(e.messageFrom, { business: f.business.name, message: opts.message }))
  if (kind === 'confirmed') paragraphs.push(...depositParagraphs(m, f, locale))
  const cta = kind === 'confirmed' ? (f.manageUrl ? { label: e.viewBooking, url: f.manageUrl } : undefined) : opts.bookUrl ? { label: e.bookAgain, url: opts.bookUrl } : undefined
  return {
    subject: fmt(copy[0], vars),
    content: { lang: locale, preheader: paragraphs[0], heading: copy[1], paragraphs, details: details(m, f, locale), ...(cta ? { cta } : {}), note: contactLine(m, f), footer: footer(m, f) },
  }
}
