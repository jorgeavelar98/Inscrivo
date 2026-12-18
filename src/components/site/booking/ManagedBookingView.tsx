import type { Business } from '@/lib/businesses/model'
import type { Messages } from '@/lib/i18n/messages'
import type { Locale } from '@/lib/i18n/locale'
import type { ManagedBooking } from '@/lib/booking/public'
import type { CustomerKey } from '@/lib/booking/customer'
import { customerRow, customerRules } from '@/lib/booking/customer'
import { customerActionsFor, type CustomerCancelPlan } from '@/lib/booking/manage'
import { CUSTOMER_ACCESS_ERRORS, isAccessRefusal } from '@/lib/booking/customer-access'
import { totalLabel } from '@/lib/booking/present'
import { fmt } from '@/lib/i18n/locale'
import { formatMoney } from '@/lib/money'
import { formatInZone } from '@/lib/time'
import { Icon } from '@/components/ui/Icon'
import { siteButtonClasses } from '@/components/site/primitives'
import { payStep, type CardAcceptance } from '@/lib/payments/owed'
import { CustomerBookingActions, type CancelOffer } from './CustomerBookingActions'

/** Statuses where "contact the business" still helps (a held booking is let go on its pay page) */
const OPEN = ['pending', 'confirmed', 'ready']

/**
 * A booking or order as its customer sees it, with what they can still do: pay a deposit owed by
 * card, add it to their calendar, cancel or withdraw it, change its time. The same view for the
 * manage link (/booking/<token>) and the signed-in customer (/account/<reference>); `paths` are
 * that page's own.
 */
export function ManagedBookingView({ business, m, locale, booking, bookingKey, cards, notice, paths }: {
  business: Business
  m: Messages
  locale: Locale
  booking: ManagedBooking
  bookingKey: CustomerKey
  /** What the business accepts by card now (cardAcceptanceCached) */
  cards: CardAcceptance
  notice: string | null
  paths: { self: string; pay: string | null; calendar: string | null; reschedule: string | null }
}) {
  const b = m.book
  const o = m.order
  const t = m.manage
  const order = booking.type === 'preorder'
  const money = (cents: number) => formatMoney(cents, locale)
  const when = formatInZone(booking.startsAt, business.timezone, locale, { weekday: 'long', month: 'long', day: 'numeric', year: 'numeric', hour: 'numeric', minute: '2-digit' })
  const pickupEnd = formatInZone(booking.endsAt, business.timezone, locale, { hour: 'numeric', minute: '2-digit' })
  const adjustment = booking.pricing.adjustment
  const returning = booking.card ? booking.card.refundedCents + booking.card.pendingRefundCents : 0
  const rows: [string, string][] = [
    ...(order
      ? ([
          [o.items, booking.lines.map((l) => `${l.quantity} × ${l.name}${l.options.length ? ` (${l.options.join(', ')})` : ''}`).join('\n')],
          [o.pickup, `${when} – ${pickupEnd}`],
        ] as [string, string][])
      : ([
          [b.steps.service, [booking.serviceName, ...booking.options].join(' · ')],
          [b.steps.time, when],
        ] as [string, string][])),
    ...(booking.staffName && !order ? [[b.steps.provider, booking.staffName] as [string, string]] : []),
    [booking.pricing.isEstimate ? b.estimate : b.total, totalLabel(booking.pricing, m, locale)],
    ...(booking.payment.depositCents > 0 ? [[b.deposit, `${money(booking.payment.depositCents)} · ${b.depositStatus[booking.payment.depositStatus]}`] as [string, string]] : []),
    ...(returning > 0 ? [[t.refund, `${money(returning)} · ${booking.card?.pendingRefundCents ? t.refundOnWay : t.refundDone}`] as [string, string]] : []),
    ...(adjustment?.note ? [[o.priceNote, adjustment.note] as [string, string]] : []),
    [order ? o.reference : b.reference, booking.reference],
  ]
  const active = !order && ['pending', 'confirmed', 'awaiting_payment'].includes(booking.status)
  // Where the payment goes (payStep): what can be paid by card, or a held booking the business
  // can't take card money for now, whose pay page says why and lets the time go
  const step = payStep({ status: booking.status, payment: booking.payment, endsAt: booking.endsAt, isEstimate: booking.pricing.isEstimate }, cards)
  const payHref = step && paths.pay
  const calendarHref = active && paths.calendar

  const rules = customerRules(business)
  const actions = customerActionsFor(customerRow(booking), rules)
  const cancel = actions.cancel.ok ? cancelOffer(actions.cancel.plan as CustomerCancelPlan) : null
  const rescheduleHref = actions.reschedule.ok ? paths.reschedule : null
  const vars = { business: business.name, hours: rules.cancellationWindowHours }
  // Why the customer can't do it online: the window, the business itself (its lock or plan), or its choice
  const help =
    !actions.cancel.ok && actions.cancel.reason === 'outside_window'
      ? fmt(t.tooLate, vars)
      : cancel && !order && !actions.reschedule.ok && isAccessRefusal(actions.reschedule.reason)
        ? m.errors[CUSTOMER_ACCESS_ERRORS[actions.reschedule.reason]]
        : cancel && !order && !actions.reschedule.ok && actions.reschedule.reason === 'reschedule_off'
          ? fmt(t.changeTimeContact, vars)
          : !cancel && OPEN.includes(booking.status)
            ? fmt(b.manageLater, vars)
            : null

  function cancelOffer(plan: CustomerCancelPlan): CancelOffer {
    const kept = Math.max((booking.card?.refundableCents ?? 0) - plan.refundCents, 0)
    const lines = [
      ...(plan.refundCents > 0 ? [fmt(t.refundBack, { amount: money(plan.refundCents) })] : []),
      ...(kept > 0 ? [fmt(plan.late ? t.keptLate : t.keptByPolicy, { ...vars, amount: money(kept) })] : []),
      ...(plan.keptByHandCents > 0 ? [fmt(t.byHand, { ...vars, amount: money(plan.keptByHandCents) })] : []),
    ]
    return { withdraw: plan.withdraw, refundCents: plan.refundCents, lines }
  }

  // A one-time banner from where the customer came from: one entry per notice
  const canceled = booking.status === 'canceled'
  const notices: Record<string, { icon: 'check' | 'info'; text: string } | null> = {
    paid: booking.payment.depositStatus === 'paid' ? { icon: 'check', text: m.pay.paid } : null,
    paid_twice: { icon: 'info', text: m.pay.paidTwiceNotice },
    canceled: canceled ? { icon: 'check', text: order ? t.canceledOrderNotice : t.canceledNotice } : null,
    withdrawn: canceled ? { icon: 'check', text: t.withdrawnNotice } : null,
    moved: { icon: 'check', text: t.movedNotice },
  }
  const shown = notice ? notices[notice] ?? null : null
  const { phone, email } = business.contact
  return (
    <div className="mx-auto w-full max-w-xl px-4 py-12 sm:px-6">
      {shown && (
        <p role="status" className="mb-6 flex items-center gap-2 rounded-xl border border-site-border bg-site-surface px-4 py-3 text-sm font-medium">
          <Icon name={shown.icon} className="h-4 w-4 shrink-0 text-brand" />
          {shown.text}
        </p>
      )}
      <p className="text-sm font-semibold uppercase tracking-wider text-brand">{b.status[booking.status]}</p>
      <h1 className="mt-2 font-heading text-3xl font-bold">{order ? o.orderTitle : b.bookingTitle}</h1>
      <dl className="mt-8 divide-y divide-site-border rounded-xl border border-site-border bg-site-surface text-sm">
        {rows.map(([label, value]) => (
          <div key={label} className="flex items-baseline justify-between gap-4 px-4 py-3">
            <dt className="shrink-0 text-site-muted">{label}</dt>
            <dd className="min-w-0 whitespace-pre-line break-words text-right font-medium">{value}</dd>
          </div>
        ))}
      </dl>
      {(payHref || calendarHref) && (
        <div className="mt-6 flex flex-col gap-3 sm:flex-row">
          {payHref && step && (
            <a href={payHref} className={siteButtonClasses('solid')}>
              {step.kind === 'held' ? m.pay.heldOptions : step.owed.purpose === 'hold' ? m.pay.finishPaying : `${m.pay.payByCard} · ${money(step.owed.cents)}`}
            </a>
          )}
          {calendarHref && (
            <a href={calendarHref} className={siteButtonClasses(payHref ? 'outline' : 'solid')}>
              <Icon name="calendar" className="h-4 w-4" />
              {b.addToCalendar}
            </a>
          )}
        </div>
      )}
      {(cancel || rescheduleHref) && (
        <CustomerBookingActions
          businessId={business.id}
          bookingKey={bookingKey}
          version={booking.version}
          order={order}
          cancel={cancel}
          rescheduleHref={rescheduleHref}
          doneHref={paths.self}
        />
      )}
      {help && (
        <div className="mt-8 text-sm text-site-muted">
          <p>{help}</p>
          {(phone || email) && (
            <p className="mt-2 flex flex-wrap gap-x-4 gap-y-1 font-semibold text-brand">
              {phone && <a href={`tel:${phone.replace(/[^\d+]/g, '')}`}>{fmt(t.call, { phone })}</a>}
              {email && <a href={`mailto:${email}`}>{fmt(t.email, vars)}</a>}
            </p>
          )}
        </div>
      )}
    </div>
  )
}
