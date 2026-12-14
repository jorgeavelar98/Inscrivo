'use client'

import { useState, type ReactNode } from 'react'
import { useTranslation } from '@/lib/i18n/provider'
import { formatMoney } from '@/lib/money'
import { fmt } from '@/lib/i18n/locale'
import { formatDateTime, formatInZone, formatTime } from '@/lib/time'
import { ownerActions, statusTone, type OwnerAction } from '@/lib/booking/manage'
import { transitionBooking } from '@/lib/booking/actions'
import type { DashboardBooking } from '@/lib/booking/dashboard'
import { Modal } from '@/components/ui/Modal'
import { Badge } from '@/components/ui/Badge'
import { Button } from '@/components/ui/Button'
import { FormField, Textarea } from '@/components/ui/Form'
import { Icon } from '@/components/ui/Icon'
import { useActionRunner } from '@/components/dashboard/useActionRunner'

/** Actions that send the customer an email, so a message can go with it */
export const EMAILING: OwnerAction[] = ['confirm', 'mark_ready', 'decline', 'cancel', 'deposit_received']
export const DANGER: OwnerAction[] = ['decline', 'cancel', 'no_show']

export function DetailRow({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="grid grid-cols-[7.5rem_1fr] gap-3 py-2.5 text-sm">
      <dt className="text-muted">{label}</dt>
      <dd className="min-w-0 break-words font-medium text-primary">{children}</dd>
    </div>
  )
}

/** One booking: details, answers, history, and what the business can do with it now. */
export function BookingDetail({ booking, businessId, timezone, canManage, canCancel, onClose }: {
  booking: DashboardBooking
  businessId: string
  timezone: string
  canManage: boolean
  canCancel: boolean
  onClose: () => void
}) {
  const { m, locale } = useTranslation()
  const b = m.bookings
  const { run, pending, running } = useActionRunner()
  const [message, setMessage] = useState('')
  const actions = ownerActions({ status: booking.status, type: 'appointment', payment: booking.payment }).filter((a) =>
    a === 'cancel' || a === 'reopen' ? canCancel : canManage,
  )
  const showMessage = actions.some((a) => EMAILING.includes(a)) && Boolean(booking.customer.email)

  function act(action: OwnerAction) {
    run(() => transitionBooking({ businessId, bookingId: booking.id, action, expectedStatus: booking.status, message: message.trim() || null }), {
      key: action,
      onSuccess: (r) => {
        setMessage('')
        if (!['confirmed', 'pending'].includes(r.status)) onClose()
      },
      success: b.done,
    })
  }

  const when = `${formatInZone(booking.startsAt, timezone, locale, { weekday: 'long', month: 'long', day: 'numeric' })}, ${formatTime(booking.startsAt, timezone, locale)} – ${formatTime(booking.endsAt, timezone, locale)}`

  return (
    <Modal
      closeLabel={m.common.close}
      open
      onClose={onClose}
      title={booking.customer.name}
      description={<Badge tone={statusTone(booking.status)}>{m.book.status[booking.status]}</Badge>}
      footer={
        actions.length > 0 && (
          <div className="flex w-full flex-wrap justify-end gap-2">
            {actions.map((a) => (
              <Button key={a} size="sm" variant={DANGER.includes(a) ? 'secondary' : 'dark'} loading={running === a} disabled={pending} onClick={() => act(a)}>
                {b.actions[a]}
              </Button>
            ))}
          </div>
        )
      }
    >
      <dl className="divide-y divide-border">
        <DetailRow label={b.when}>{when}</DetailRow>
        <DetailRow label={b.service}>{[booking.serviceName, ...booking.options].join(' · ')}</DetailRow>
        {booking.staffName && <DetailRow label={b.staff}>{booking.staffName}</DetailRow>}
        <DetailRow label={b.customer}>
          <span className="block">{booking.customer.name}</span>
          {booking.customer.email && <a href={`mailto:${booking.customer.email}`} className="block text-accent hover:underline">{booking.customer.email}</a>}
          {booking.customer.phone && <a href={`tel:${booking.customer.phone}`} className="block text-accent hover:underline">{booking.customer.phone}</a>}
        </DetailRow>
        <DetailRow label={booking.isEstimate ? m.book.estimate : b.total}>{formatMoney(booking.totalCents, locale)}</DetailRow>
        {booking.payment.depositCents > 0 && (
          <DetailRow label={b.deposit}>
            {formatMoney(booking.payment.depositCents, locale)} · {b.depositStatus[booking.payment.depositStatus]}
          </DetailRow>
        )}
        <DetailRow label={b.reference}><span className="font-mono tracking-wider">{booking.reference}</span></DetailRow>
        {booking.notes && <DetailRow label={b.notes}><span className="whitespace-pre-line">{booking.notes}</span></DetailRow>}
        <AnswerRows answers={booking.answers} />
        {booking.policiesAcceptedAt && <DetailRow label={m.book.policiesTitle}>{b.policiesAccepted}</DetailRow>}
      </dl>

      {showMessage && (
        <FormField label={b.messageLabel} hint={b.messageHint} className="mt-5">
          {(p) => <Textarea {...p} rows={2} maxLength={500} value={message} onChange={(e) => setMessage(e.target.value)} />}
        </FormField>
      )}

      <History audit={booking.audit} timezone={timezone} />
    </Modal>
  )
}

/** The customer's answers, with signed links for files. Order answers name their item. */
export function AnswerRows({ answers, lineName }: { answers: DashboardBooking['answers']; lineName?: (line: number) => string | null }) {
  const { m } = useTranslation()
  const b = m.bookings
  return (
    <>
      {answers.map((a, i) => {
        const item = a.line !== undefined && lineName ? lineName(a.line) : null
        return (
          <DetailRow key={`${a.line ?? ''}-${a.fieldId}-${i}`} label={item ? `${item} · ${a.label}` : a.label}>
            {a.type === 'file_upload' ? (
              a.urls.length ? (
                <span className="flex flex-wrap gap-x-4 gap-y-1">
                  {a.urls.map((url, n) =>
                    url ? (
                      <a key={n} href={url} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 text-accent hover:underline">
                        <Icon name="external" className="h-3.5 w-3.5" />
                        {a.urls.length > 1 ? fmt(b.openFileN, { n: n + 1 }) : b.openFile}
                      </a>
                    ) : (
                      <span key={n}>—</span>
                    ),
                  )}
                </span>
              ) : (
                '—'
              )
            ) : (
              <span className="whitespace-pre-line">{a.value}</span>
            )}
          </DetailRow>
        )
      })}
    </>
  )
}

/** Who did what, oldest first. */
export function History({ audit, timezone }: { audit: DashboardBooking['audit']; timezone: string }) {
  const { m, locale } = useTranslation()
  const b = m.bookings
  return (
    <details className="mt-5 text-sm">
      <summary className="cursor-pointer font-semibold text-primary">{b.history}</summary>
      <ol className="mt-2 space-y-1.5 text-muted">
        {audit.map((e, i) => (
          <li key={i}>
            <span className="text-primary">{b.actions[e.action] ?? e.action}</span> · {b.actors[e.actor]} · {formatDateTime(e.at, timezone, locale)}
            {e.note && <span className="block italic">“{e.note}”</span>}
          </li>
        ))}
      </ol>
    </details>
  )
}
