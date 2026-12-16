'use client'

import { useState, type ReactNode } from 'react'
import { useTranslation } from '@/lib/i18n/provider'
import { formatMoney } from '@/lib/money'
import { fmt } from '@/lib/i18n/locale'
import { formatDateTime, formatInZone, formatTime } from '@/lib/time'
import { CLOSES_WITH_REFUND, managedRow, ownerActionsFor, planOwnerAction, refundBlocksClose, statusTone, type OwnerAction } from '@/lib/booking/manage'
import type { BookingStatus } from '@/lib/booking/status'
import type { Permission } from '@/lib/rbac'
import { transitionBooking } from '@/lib/booking/actions'
import type { DashboardBooking } from '@/lib/booking/dashboard'
import { Modal } from '@/components/ui/Modal'
import { Badge } from '@/components/ui/Badge'
import { Button } from '@/components/ui/Button'
import { FormField, Textarea } from '@/components/ui/Form'
import { Icon } from '@/components/ui/Icon'
import { useActionRunner } from '@/components/dashboard/useActionRunner'
import { useToast } from '@/components/ui/Toast'
import { CloseWithRefundDialog, DepositRow, RefundDialog, refundableBy } from './CardDeposit'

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
export function BookingDetail({ booking, businessId, timezone, can, onClose }: {
  booking: DashboardBooking
  businessId: string
  timezone: string
  /** The member's permissions (hasPermission for their role) */
  can: (p: Permission) => boolean
  onClose: () => void
}) {
  const { m, locale } = useTranslation()
  const b = m.bookings
  const { actions, act, message, setMessage, showMessage, refundBlocked, dialog, setDialog, closeAction, running, pending } = useOwnerActions({ booking, businessId, can, onClose })

  const when = `${formatInZone(booking.startsAt, timezone, locale, { weekday: 'long', month: 'long', day: 'numeric' })}, ${formatTime(booking.startsAt, timezone, locale)} – ${formatTime(booking.endsAt, timezone, locale)}`

  return (
    <>
    <Modal
      closeLabel={m.common.close}
      open={!dialog}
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
            {refundBlocked && <p className="w-full text-right text-xs text-muted">{b.payment.needsRefunder}</p>}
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
        <DepositRow booking={booking} timezone={timezone} can={can} onRefund={() => setDialog('refund')} />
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
    {dialog === 'refund' && <RefundDialog booking={booking} businessId={businessId} onClose={() => setDialog(null)} />}
    {dialog && dialog !== 'refund' && (
      <CloseWithRefundDialog
        booking={booking}
        title={b.actions[dialog]}
        confirmLabel={b.actions[dialog]}
        initialMessage={message}
        busy={closeAction.pending}
        onCancel={() => setDialog(null)}
        onConfirm={(refundCents, msg) => closeAction.run(dialog, refundCents, msg)}
      />
    )}
    </>
  )
}

/** Statuses a booking stays open in after an action (anything else closes the detail) */
const STILL_OPEN: readonly BookingStatus[] = ['pending', 'confirmed', 'ready']

/**
 * What the business can do with a booking or order from its detail, shared by both views: the
 * actions this member may take (ownerActionsFor: permissions, card money included), whether a
 * message can go with them (an action that emails the customer), whether refunds are what holds
 * a decline or cancel back, and running one (a decline or cancel of a booking holding card money
 * asks about the refund first).
 */
export function useOwnerActions({ booking, businessId, can, onClose }: { booking: DashboardBooking; businessId: string; can: (p: Permission) => boolean; onClose: () => void }) {
  const { m } = useTranslation()
  const { run, pending, running } = useActionRunner()
  const [message, setMessage] = useState('')
  const [dialog, setDialog] = useState<OwnerAction | 'refund' | null>(null)
  const closeAction = useCloseAction({ businessId, booking, onClose })
  const row = managedRow(booking)
  const actions = ownerActionsFor(row, can)
  const emails = actions.some((a) => {
    const planned = planOwnerAction(row, a)
    return planned.ok && planned.plan.email !== null
  })

  function act(action: OwnerAction) {
    if (CLOSES_WITH_REFUND.includes(action) && refundableBy(booking, can) > 0) return setDialog(action)
    run(() => transitionBooking({ businessId, bookingId: booking.id, action, expectedStatus: booking.status, expectedVersion: booking.version, message: message.trim() || null }), {
      key: action,
      onSuccess: (r) => {
        setMessage('')
        if (!STILL_OPEN.includes(r.status)) onClose()
      },
      success: m.bookings.done,
    })
  }

  return {
    actions,
    act,
    message,
    setMessage,
    showMessage: emails && Boolean(booking.customer.email),
    refundBlocked: refundBlocksClose(row, can),
    dialog,
    setDialog,
    closeAction,
    running,
    pending,
  }
}

/**
 * Runs a decline or cancel with an optional card refund and reports both: the refund can fail at
 * Stripe after the booking changed, and the owner must know to retry it from the booking.
 */
export function useCloseAction({ businessId, booking, onClose }: { businessId: string; booking: DashboardBooking; onClose: () => void }) {
  const { m } = useTranslation()
  const toast = useToast()
  const { run, pending } = useActionRunner()
  return {
    pending,
    run(action: OwnerAction, refundCents: number | null, message: string) {
      run(() => transitionBooking({ businessId, bookingId: booking.id, action, expectedStatus: booking.status, expectedVersion: booking.version, message: message.trim() || null, refundCents }), {
        onSuccess: (r) => {
          // Only a refund Stripe took is "sent"; otherwise the change stands and the owner hears why not
          if (r.refund === 'sent') toast(m.bookings.payment.doneWithRefund)
          else if (r.refund) toast(r.refund === 'refund_too_large' ? m.bookings.payment.refundTooLargeAfter : m.bookings.payment.refundFailedAfter, 'danger')
          else toast(m.bookings.done)
          onClose()
        },
      })
    },
  }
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
            {e.from_starts_at && e.to_starts_at && (
              <span className="block">{formatDateTime(e.from_starts_at, timezone, locale)} → {formatDateTime(e.to_starts_at, timezone, locale)}</span>
            )}
            {e.note && <span className="block italic">“{e.note}”</span>}
          </li>
        ))}
      </ol>
    </details>
  )
}
