'use client'

import { useState } from 'react'
import { useTranslation } from '@/lib/i18n/provider'
import { fmt } from '@/lib/i18n/locale'
import { formatMoney } from '@/lib/money'
import { formatInZone, formatTime } from '@/lib/time'
import { ownerActions, statusTone, type OwnerAction } from '@/lib/booking/manage'
import { adjustOrderPrice, transitionBooking } from '@/lib/booking/actions'
import { ADJUSTABLE_STATUSES } from '@/lib/booking/prep'
import { totalLabel } from '@/lib/booking/present'
import { depositFor } from '@/lib/booking/pricing'
import type { DepositRule } from '@/lib/booking/settings'
import type { DashboardBooking } from '@/lib/booking/dashboard'
import { Modal } from '@/components/ui/Modal'
import { Badge } from '@/components/ui/Badge'
import { Button } from '@/components/ui/Button'
import { FormField, Textarea } from '@/components/ui/Form'
import { Input } from '@/components/ui/Field'
import { MoneyInput } from '@/components/ui/MoneyInput'
import { useActionRunner } from '@/components/dashboard/useActionRunner'
import { AnswerRows, DANGER, DetailRow, EMAILING, History } from '../bookings/BookingDetail'

/**
 * One pickup order: its lines, pickup window, answers and history, the status buttons, and the
 * final price (an estimate is confirmed with its price; a confirmed order's price can change).
 */
export function OrderDetail({ order, businessId, timezone, depositRule, canManage, canCancel, onClose }: {
  order: DashboardBooking
  businessId: string
  timezone: string
  depositRule: DepositRule
  canManage: boolean
  canCancel: boolean
  onClose: () => void
}) {
  const { m, locale } = useTranslation()
  const b = m.bookings
  const o = m.orders
  const { run, pending, running } = useActionRunner()
  const [message, setMessage] = useState('')
  const [pricing, setPricing] = useState(false)
  const estimate = order.isEstimate
  const actions = ownerActions({ status: order.status, type: 'preorder', payment: order.payment }).filter((a) =>
    // An estimate is confirmed through its price, not as it stands
    (estimate && (a === 'confirm' || a === 'deposit_received') ? false : true) && (a === 'cancel' || a === 'reopen' ? canCancel : canManage),
  )
  const canPrice = canManage && ADJUSTABLE_STATUSES.includes(order.status)
  const showMessage = actions.some((a) => EMAILING.includes(a)) && Boolean(order.customer.email)

  function act(action: OwnerAction) {
    run(() => transitionBooking({ businessId, bookingId: order.id, action, expectedStatus: order.status, message: message.trim() || null }), {
      key: action,
      onSuccess: (r) => {
        setMessage('')
        if (!['confirmed', 'pending', 'ready'].includes(r.status)) onClose()
      },
      success: b.done,
    })
  }

  const pickup = `${formatInZone(order.startsAt, timezone, locale, { weekday: 'long', month: 'long', day: 'numeric' })}, ${formatTime(order.startsAt, timezone, locale)} – ${formatTime(order.endsAt, timezone, locale)}`

  return (
    <>
      <Modal
        closeLabel={m.common.close}
        open={!pricing}
        onClose={onClose}
        title={order.customer.name}
        description={<Badge tone={statusTone(order.status)}>{m.book.status[order.status]}</Badge>}
        footer={
          (actions.length > 0 || canPrice) && (
            <div className="flex w-full flex-wrap justify-end gap-2">
              {canPrice && (
                <Button size="sm" variant={estimate && order.status === 'pending' ? 'dark' : 'secondary'} disabled={pending} onClick={() => setPricing(true)}>
                  {estimate && order.status === 'pending' ? o.confirmWithPrice : estimate ? o.setPrice : o.changePrice}
                </Button>
              )}
              {actions.map((a) => (
                <Button key={a} size="sm" variant={DANGER.includes(a) ? 'secondary' : 'dark'} loading={running === a} disabled={pending} onClick={() => act(a)}>
                  {a === 'cancel' ? o.cancelOrder : b.actions[a]}
                </Button>
              ))}
            </div>
          )
        }
      >
        <dl className="divide-y divide-border">
          <DetailRow label={o.pickup}>{pickup}</DetailRow>
          <DetailRow label={o.items}>
            <ul className="space-y-1.5">
              {order.lines.map((l, i) => (
                <li key={i}>
                  <span className="font-semibold">{l.quantity} × {l.name}</span>
                  {l.options.length > 0 && <span className="block font-normal text-muted">{l.options.join(', ')}</span>}
                  {l.notes && <span className="block font-normal italic text-muted">“{l.notes}”</span>}
                </li>
              ))}
            </ul>
          </DetailRow>
          <DetailRow label={b.customer}>
            <span className="block">{order.customer.name}</span>
            {order.customer.email && <a href={`mailto:${order.customer.email}`} className="block text-accent hover:underline">{order.customer.email}</a>}
            {order.customer.phone && <a href={`tel:${order.customer.phone}`} className="block text-accent hover:underline">{order.customer.phone}</a>}
          </DetailRow>
          <DetailRow label={estimate ? m.book.estimate : order.adjustment ? o.finalPrice : b.total}>
            {totalLabel(order, m, locale)}
            {estimate && <Badge tone="warning" className="ml-2">{o.estimate}</Badge>}
            {order.adjustment && (
              <span className="block font-normal text-muted">
                {fmt(o.adjustedFrom, { amount: formatMoney(order.adjustment.fromCents, locale) })}
                {order.adjustment.note && ` · ${order.adjustment.note}`}
              </span>
            )}
          </DetailRow>
          {order.payment.depositCents > 0 && (
            <DetailRow label={b.deposit}>
              {formatMoney(order.payment.depositCents, locale)} · {b.depositStatus[order.payment.depositStatus]}
            </DetailRow>
          )}
          <DetailRow label={b.reference}><span className="font-mono tracking-wider">{order.reference}</span></DetailRow>
          {order.notes && <DetailRow label={b.notes}><span className="whitespace-pre-line">{order.notes}</span></DetailRow>}
          <AnswerRows answers={order.answers} lineName={(line) => (order.lines.length > 1 ? order.lines[line]?.name ?? null : null)} />
          {order.policiesAcceptedAt && <DetailRow label={m.book.policiesTitle}>{b.policiesAccepted}</DetailRow>}
        </dl>

        {showMessage && (
          <FormField label={b.messageLabel} hint={b.messageHint} className="mt-5">
            {(p) => <Textarea {...p} rows={2} maxLength={500} value={message} onChange={(e) => setMessage(e.target.value)} />}
          </FormField>
        )}

        <History audit={order.audit} timezone={timezone} />
      </Modal>

      {pricing && (
        <PriceDialog order={order} businessId={businessId} depositRule={depositRule} onCancel={() => setPricing(false)} onDone={onClose} />
      )}
    </>
  )
}

/** Port of Preordy's price adjustment: the final total, a reason the customer sees, a message. */
function PriceDialog({ order, businessId, depositRule, onCancel, onDone }: {
  order: DashboardBooking
  businessId: string
  depositRule: DepositRule
  onCancel: () => void
  onDone: () => void
}) {
  const { m, locale } = useTranslation()
  const o = m.orders
  const { run, pending } = useActionRunner()
  const confirming = order.status === 'pending'
  const [cents, setCents] = useState<number | null>(order.isEstimate ? null : order.totalCents)
  const [note, setNote] = useState(order.adjustment?.note ?? '')
  const [message, setMessage] = useState('')
  const quote = order.isEstimate && order.totalCents === 0
  const settled = order.payment.depositStatus === 'paid' || order.payment.depositStatus === 'refunded'
  // The same rule the server applies (adjustPricing): the order's own, else the business's
  const deposit = cents === null ? null : settled ? order.payment.depositCents : depositFor(order.depositRule ?? depositRule, cents, false)

  function save() {
    if (cents === null) return
    run(
      () => adjustOrderPrice({ businessId, bookingId: order.id, expectedStatus: order.status, finalCents: cents, note: note.trim() || null, message: message.trim() || null, confirm: confirming }),
      { success: order.customer.email ? o.priceSavedEmailed : o.priceSaved, onSuccess: onDone },
    )
  }

  return (
    <Modal
      closeLabel={m.common.close}
      open
      onClose={onCancel}
      title={o.priceTitle}
      description={order.customer.name}
      footer={
        <div className="flex w-full justify-end gap-2">
          <Button size="sm" variant="secondary" onClick={onCancel} disabled={pending}>{m.common.cancel}</Button>
          <Button size="sm" variant="dark" onClick={save} loading={pending} disabled={cents === null}>{confirming ? o.confirmWithPrice : o.setPrice}</Button>
        </div>
      }
    >
      <div className="space-y-5">
        {order.isEstimate && (
          <p className="text-sm text-muted">
            {quote ? o.priceHintQuote : fmt(o.priceHint, { amount: formatMoney(order.totalCents, locale), kind: o.priceFrom })}
          </p>
        )}
        <FormField label={o.priceLabel}>
          {(p) => <MoneyInput {...p} value={cents} onChange={setCents} autoFocus className="w-48" />}
        </FormField>
        {deposit !== null && deposit > 0 && (
          <p className="text-sm text-primary">{settled ? o.depositSettled : fmt(o.newDeposit, { amount: formatMoney(deposit, locale) })}</p>
        )}
        <FormField label={o.priceNote}>
          {(p) => <Input {...p} maxLength={300} value={note} placeholder={o.priceNotePlaceholder} onChange={(e) => setNote(e.target.value)} />}
        </FormField>
        {order.customer.email && (
          <FormField label={m.bookings.messageLabel} hint={m.bookings.messageHint}>
            {(p) => <Textarea {...p} rows={2} maxLength={500} value={message} onChange={(e) => setMessage(e.target.value)} />}
          </FormField>
        )}
      </div>
    </Modal>
  )
}
