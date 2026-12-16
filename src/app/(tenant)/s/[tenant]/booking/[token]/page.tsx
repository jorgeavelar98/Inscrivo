import type { Metadata } from 'next'
import { notFound } from 'next/navigation'
import { getTenantPage } from '@/lib/tenant/page'
import { loadBookingByToken } from '@/lib/booking/public'
import { totalLabel } from '@/lib/booking/present'
import { fmt } from '@/lib/i18n/locale'
import { formatMoney } from '@/lib/money'
import { formatInZone } from '@/lib/time'
import { Icon } from '@/components/ui/Icon'
import { siteButtonClasses } from '@/components/site/primitives'
import { cardPayable } from '@/lib/payments/owed'
import { cardDepositsAvailable } from '@/lib/payments/deposit'

export async function generateMetadata({ params }: PageProps<'/s/[tenant]/booking/[token]'>): Promise<Metadata> {
  const { tenant, token } = await params
  const { business, m } = await getTenantPage(tenant)
  const booking = await loadBookingByToken(business.id, token)
  return { title: booking?.type === 'preorder' ? m.order.orderTitle : m.book.bookingTitle, robots: { index: false, follow: false } }
}

/**
 * A booking's own page, reached from the confirmation screen and emails. Read-only in Phase 3:
 * cancel and reschedule by the customer come with Phase 6.
 */
export default async function ManageBookingPage({ params, searchParams }: PageProps<'/s/[tenant]/booking/[token]'>) {
  const { tenant, token } = await params
  const query = await searchParams
  const { business, m, locale } = await getTenantPage(tenant)
  const booking = await loadBookingByToken(business.id, token)
  if (!booking) notFound()
  const b = m.book
  const o = m.order
  const order = booking.type === 'preorder'
  const when = formatInZone(booking.startsAt, business.timezone, locale, { weekday: 'long', month: 'long', day: 'numeric', year: 'numeric', hour: 'numeric', minute: '2-digit' })
  const pickupEnd = formatInZone(booking.endsAt, business.timezone, locale, { hour: 'numeric', minute: '2-digit' })
  const adjustment = booking.pricing.adjustment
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
    ...(booking.payment.depositCents > 0 ? [[b.deposit, `${formatMoney(booking.payment.depositCents, locale)} · ${m.book.depositStatus[booking.payment.depositStatus]}`] as [string, string]] : []),
    ...(adjustment?.note ? [[o.priceNote, adjustment.note] as [string, string]] : []),
    [order ? o.reference : b.reference, booking.reference],
  ]
  const active = !order && ['pending', 'confirmed', 'awaiting_payment'].includes(booking.status)
  // What can be paid by card, by the one card rule (held bookings finish paying on the pay page)
  const owed = cardPayable({ status: booking.status, payment: booking.payment, endsAt: booking.endsAt, isEstimate: booking.pricing.isEstimate }, await cardDepositsAvailable(business))
  const payHref = owed ? `/booking/${token}/pay` : null
  // A one-time banner from where the customer came from (the pay page): one entry per notice
  const notices: Record<string, { icon: 'check' | 'info'; text: string } | null> = {
    paid: booking.payment.depositStatus === 'paid' ? { icon: 'check', text: m.pay.paid } : null,
    paid_twice: { icon: 'info', text: m.pay.paidTwiceNotice },
  }
  const notice = typeof query.notice === 'string' ? notices[query.notice] ?? null : null
  return (
    <div className="mx-auto w-full max-w-xl px-4 py-12 sm:px-6">
      {notice && (
        <p role="status" className="mb-6 flex items-center gap-2 rounded-xl border border-site-border bg-site-surface px-4 py-3 text-sm font-medium">
          <Icon name={notice.icon} className="h-4 w-4 shrink-0 text-brand" />
          {notice.text}
        </p>
      )}
      <p className="text-sm font-semibold uppercase tracking-wider text-brand">{b.status[booking.status]}</p>
      <h1 className="mt-2 font-heading text-3xl font-bold">{order ? o.orderTitle : b.bookingTitle}</h1>
      <dl className="mt-8 divide-y divide-site-border rounded-xl border border-site-border bg-site-surface text-sm">
        {rows.map(([label, value]) => (
          <div key={label} className="flex items-baseline justify-between gap-4 px-4 py-3">
            <dt className="text-site-muted">{label}</dt>
            <dd className="whitespace-pre-line text-right font-medium">{value}</dd>
          </div>
        ))}
      </dl>
      {(payHref || active) && (
        <div className="mt-6 flex flex-col gap-3 sm:flex-row">
          {payHref && owed && (
            <a href={payHref} className={siteButtonClasses('solid')}>
              {owed.purpose === 'hold' ? m.pay.finishPaying : `${m.pay.payByCard} · ${formatMoney(owed.cents, locale)}`}
            </a>
          )}
          {active && (
            <a href={`/booking/${token}/calendar`} className={siteButtonClasses(payHref ? 'outline' : 'solid')}>
              <Icon name="calendar" className="h-4 w-4" />
              {b.addToCalendar}
            </a>
          )}
        </div>
      )}
      <p className="mt-8 text-sm text-site-muted">{fmt(b.manageLater, { business: business.name })}</p>
    </div>
  )
}
