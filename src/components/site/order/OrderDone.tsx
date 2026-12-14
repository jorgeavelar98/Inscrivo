'use client'

import { useTranslation } from '@/lib/i18n/provider'
import { fmt } from '@/lib/i18n/locale'
import { formatMoney } from '@/lib/money'
import { formatTime } from '@/lib/time'
import { METHOD_LABELS } from '@/lib/booking/settings'
import { totalLabel } from '@/lib/booking/present'
import type { OrderResult } from '@/lib/booking/order-actions'
import { Icon } from '@/components/ui/Icon'
import { siteButtonClasses } from '../primitives'

/** After placing an order: confirmed or received, the order code, pickup, deposit instructions. */
export function OrderDone({ result, timezone, businessName }: { result: OrderResult; timezone: string; businessName: string }) {
  const { m, locale } = useTranslation()
  const o = m.order
  const b = m.book
  const confirmed = result.status === 'confirmed'
  const day = new Intl.DateTimeFormat(locale, { timeZone: timezone, weekday: 'long', month: 'long', day: 'numeric' }).format(new Date(result.startsAt))
  const pickup = `${day}, ${formatTime(result.startsAt, timezone, locale)} – ${formatTime(result.endsAt, timezone, locale)}`
  const email = result.email ?? ''
  return (
    <div className="text-center">
      <span className="mx-auto flex h-14 w-14 items-center justify-center rounded-full bg-brand text-brand-contrast">
        <Icon name={confirmed ? 'check' : 'clock'} className="h-7 w-7" />
      </span>
      <h1 className="mt-5 font-heading text-3xl font-bold">{confirmed ? o.doneConfirmed : o.doneRequested}</h1>
      {email && <p className="mx-auto mt-3 max-w-md text-site-muted">{fmt(confirmed ? o.doneConfirmedBody : o.doneRequestedBody, { email, business: businessName })}</p>}

      <dl className="mx-auto mt-8 max-w-md divide-y divide-site-border rounded-xl border border-site-border bg-site-surface text-left text-sm">
        <div className="px-4 py-3">
          <dt className="text-site-muted">{o.items}</dt>
          <dd className="mt-1 space-y-1">
            {result.pricing.lines.map((l, i) => (
              <p key={i} className="flex justify-between gap-3 font-medium">
                <span>{l.quantity} × {l.name}{l.options.length ? <span className="font-normal text-site-muted"> · {l.options.map((x) => x.label).join(', ')}</span> : null}</span>
                {l.priceType !== 'quote' && <span>{formatMoney(l.lineTotalCents, locale)}</span>}
              </p>
            ))}
          </dd>
        </div>
        <Row label={o.pickup} value={pickup} />
        <Row label={result.pricing.isEstimate ? b.estimate : b.total} value={totalLabel(result.pricing, m, locale)} />
        <Row label={o.reference} value={<span className="font-mono text-base font-semibold tracking-widest">{result.reference}</span>} />
      </dl>

      {result.pricing.isEstimate && <p className="mx-auto mt-6 max-w-md text-sm text-site-muted">{fmt(o.estimateNote, { business: businessName })}</p>}
      {result.deposit.cents > 0 && result.deposit.collection === 'manual' && (
        <div className="mx-auto mt-6 max-w-md rounded-xl border border-site-border bg-site-bg p-5 text-left text-sm">
          <p className="font-semibold">{fmt(b.doneDeposit, { amount: formatMoney(result.deposit.cents, locale) })}</p>
          <ul className="mt-3 space-y-2">
            {result.deposit.methods.map((d) => (
              <li key={d.method}>
                <span className="font-semibold">{METHOD_LABELS[d.method]}</span>
                {d.handle && <span className="ml-2 font-mono">{d.handle}</span>}
                {d.instructions && <span className="block text-site-muted">{d.instructions}</span>}
              </li>
            ))}
          </ul>
        </div>
      )}
      {result.deposit.cents > 0 && result.deposit.collection === 'later' && !result.pricing.isEstimate && (
        <p className="mx-auto mt-6 max-w-md text-sm text-site-muted">{fmt(b.depositLater, { business: businessName })}</p>
      )}

      <div className="mt-8 flex flex-col justify-center gap-3 sm:flex-row">
        <a href={`/booking/${result.manageToken}`} className={siteButtonClasses('solid')}>{o.viewYourOrder}</a>
      </div>
      <a href="/order" className="mt-6 inline-block text-sm font-semibold text-brand">{o.orderAgain}</a>
    </div>
  )
}

function Row({ label, value }: { label: string; value: React.ReactNode }) {
  return (
    <div className="flex items-baseline justify-between gap-4 px-4 py-3">
      <dt className="text-site-muted">{label}</dt>
      <dd className="text-right font-medium">{value}</dd>
    </div>
  )
}
