'use client'

import { useState } from 'react'
import { useTranslation } from '@/lib/i18n/provider'
import { fmt } from '@/lib/i18n/locale'
import { formatMoney } from '@/lib/money'
import { formatTime } from '@/lib/time'
import type { DashboardBooking } from '@/lib/booking/dashboard'
import type { Permission } from '@/lib/rbac'
import { disputeOpen, paymentBadge } from '@/lib/payments/summary'
import { refundDeposit } from '@/lib/payments/actions'
import { Modal } from '@/components/ui/Modal'
import { Badge } from '@/components/ui/Badge'
import { Button } from '@/components/ui/Button'
import { FormField, Switch, Textarea } from '@/components/ui/Form'
import { Input } from '@/components/ui/Field'
import { MoneyInput } from '@/components/ui/MoneyInput'
import { useActionRunner } from '@/components/dashboard/useActionRunner'
import { DetailRow } from './BookingDetail'

/** The card payment badge for list rows and detail headers ("Paid by card", "Refunded", "Disputed"). */
export function PaymentBadge({ booking }: { booking: Pick<DashboardBooking, 'card'> }) {
  const { m } = useTranslation()
  const badge = paymentBadge(booking.card)
  return badge ? <Badge tone={badge.tone}>{m.bookings.payment.badge[badge.key]}</Badge> : null
}

/** What the booking can still refund by card, for someone allowed to refund (0 otherwise). */
export function refundableBy(booking: DashboardBooking, can: (p: Permission) => boolean): number {
  return can('payments:manage') && booking.card ? booking.card.refundableCents : 0
}

/**
 * The detail's deposit row: a manual deposit's status as before; a card deposit with what was paid,
 * refunded and still on its way, a Refund button, and a dispute warning; a held booking with when
 * its hold ends.
 */
export function DepositRow({ booking, timezone, can, onRefund }: {
  booking: DashboardBooking
  timezone: string
  can: (p: Permission) => boolean
  onRefund: () => void
}) {
  const { m, locale } = useTranslation()
  const b = m.bookings
  const p = b.payment
  const { card } = booking
  if (!card) {
    if (booking.payment.depositCents <= 0) return null
    return (
      <DetailRow label={b.deposit}>
        {formatMoney(booking.payment.depositCents, locale)} · {b.depositStatus[booking.payment.depositStatus]}
        {booking.status === 'awaiting_payment' && booking.holdExpiresAt && (
          <span className="block font-normal text-muted">{fmt(p.heldUntil, { time: formatTime(booking.holdExpiresAt, timezone, locale) })}</span>
        )}
      </DetailRow>
    )
  }
  const refundable = refundableBy(booking, can)
  return (
    <DetailRow label={b.deposit}>
      <span className="flex flex-wrap items-center gap-2">
        {fmt(p.paidByCard, { amount: formatMoney(card.paidCents, locale) })}
        <PaymentBadge booking={booking} />
      </span>
      {card.refundedCents > 0 && card.refundedCents < card.paidCents && (
        <span className="block font-normal text-muted">{fmt(p.refundedSoFar, { amount: formatMoney(card.refundedCents, locale) })}</span>
      )}
      {card.pendingRefundCents > 0 && (
        <span className="block font-normal text-muted">{fmt(p.refundOnItsWay, { amount: formatMoney(card.pendingRefundCents, locale) })}</span>
      )}
      {disputeOpen(card.disputeStatus) && <span className="mt-1 block font-normal text-danger">{p.disputeHint}</span>}
      {refundable > 0 && (
        <Button size="sm" variant="secondary" className="mt-2" onClick={onRefund}>
          {p.refund}
        </Button>
      )}
    </DetailRow>
  )
}

/** Refund any part of the card deposit that's left (owners, admins, operators in support mode). */
export function RefundDialog({ booking, businessId, onClose }: { booking: DashboardBooking; businessId: string; onClose: () => void }) {
  const { m, locale } = useTranslation()
  const p = m.bookings.payment
  const { run, pending } = useActionRunner()
  const max = booking.card?.refundableCents ?? 0
  const [cents, setCents] = useState<number | null>(max)
  const [note, setNote] = useState('')
  const tooMuch = cents !== null && cents > max

  function save() {
    if (cents === null || cents <= 0 || tooMuch) return
    run(() => refundDeposit({ businessId, bookingId: booking.id, amountCents: cents, note: note.trim() || null }), {
      onSuccess: onClose,
      success: p.refundStarted,
    })
  }

  return (
    <Modal
      closeLabel={m.common.close}
      open
      onClose={pending ? () => {} : onClose}
      title={p.refundTitle}
      description={booking.customer.name}
      footer={
        <div className="flex w-full justify-end gap-2">
          <Button size="sm" variant="secondary" onClick={onClose} disabled={pending}>{m.common.cancel}</Button>
          <Button size="sm" variant="dark" onClick={save} loading={pending} disabled={cents === null || cents <= 0 || tooMuch}>
            {fmt(p.refundAmountButton, { amount: formatMoney(cents ?? 0, locale) })}
          </Button>
        </div>
      }
    >
      <div className="space-y-5">
        <p className="text-sm text-muted">{fmt(p.refundHint, { amount: formatMoney(max, locale) })}</p>
        <FormField label={p.amount} error={tooMuch ? m.errors.refund_too_large : undefined}>
          {(f) => <MoneyInput {...f} value={cents} onChange={setCents} invalid={tooMuch} className="w-48" />}
        </FormField>
        <FormField label={p.reason} hint={p.reasonHint}>
          {(f) => <Input {...f} maxLength={300} value={note} onChange={(e) => setNote(e.target.value)} />}
        </FormField>
      </div>
    </Modal>
  )
}

/**
 * Decline or cancel a booking or order paid by card: asks whether to refund the deposit too
 * (suggested in full; the owner can change the amount or turn it off), with the message to the
 * customer.
 */
export function CloseWithRefundDialog({ booking, title, confirmLabel, initialMessage, busy, onCancel, onConfirm }: {
  booking: DashboardBooking
  title: string
  confirmLabel: string
  initialMessage: string
  busy: boolean
  onCancel: () => void
  onConfirm: (refundCents: number | null, message: string) => void
}) {
  const { m, locale } = useTranslation()
  const p = m.bookings.payment
  const max = booking.card?.refundableCents ?? 0
  const [refund, setRefund] = useState(true)
  const [cents, setCents] = useState<number | null>(max)
  const [message, setMessage] = useState(initialMessage)
  const tooMuch = refund && cents !== null && cents > max
  const invalid = refund && (cents === null || cents <= 0 || tooMuch)

  return (
    <Modal
      closeLabel={m.common.close}
      open
      onClose={busy ? () => {} : onCancel}
      title={title}
      description={booking.customer.name}
      footer={
        <div className="flex w-full justify-end gap-2">
          <Button size="sm" variant="secondary" onClick={onCancel} disabled={busy}>{m.common.back}</Button>
          <Button size="sm" variant="dark" loading={busy} disabled={invalid} onClick={() => onConfirm(refund ? cents : null, message)}>
            {refund && cents ? `${confirmLabel} · ${fmt(p.refundAmountButton, { amount: formatMoney(cents, locale) })}` : confirmLabel}
          </Button>
        </div>
      }
    >
      <div className="space-y-5">
        <Switch checked={refund} onCheckedChange={setRefund} label={p.refundWithClose} description={fmt(p.refundWithCloseHint, { amount: formatMoney(max, locale) })} />
        {refund && (
          <FormField label={p.amount} error={tooMuch ? m.errors.refund_too_large : undefined}>
            {(f) => <MoneyInput {...f} value={cents} onChange={setCents} invalid={tooMuch} className="w-48" />}
          </FormField>
        )}
        {booking.customer.email && (
          <FormField label={m.bookings.messageLabel} hint={m.bookings.messageHint}>
            {(f) => <Textarea {...f} rows={2} maxLength={500} value={message} onChange={(e) => setMessage(e.target.value)} />}
          </FormField>
        )}
      </div>
    </Modal>
  )
}
