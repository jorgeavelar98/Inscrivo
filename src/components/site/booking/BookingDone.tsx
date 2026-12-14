'use client'

import { useTranslation } from '@/lib/i18n/provider'
import { fmt } from '@/lib/i18n/locale'
import { formatMoney } from '@/lib/money'
import { METHOD_LABELS } from '@/lib/booking/settings'
import type { BookingResult } from '@/lib/booking/flow-actions'
import type { CatalogItem } from '@/lib/catalog/schema'
import { Icon } from '@/components/ui/Icon'
import { siteButtonClasses } from '../primitives'

/** The last screen: booked or requested, the booking code, deposit instructions and links. */
export function BookingDone({ result, item, timezone, businessName }: { result: BookingResult; item: CatalogItem; timezone: string; businessName: string }) {
  const { m, locale } = useTranslation()
  const b = m.book
  const confirmed = result.status === 'confirmed'
  const when = new Intl.DateTimeFormat(locale, { timeZone: timezone, weekday: 'long', month: 'long', day: 'numeric', hour: 'numeric', minute: '2-digit' }).format(new Date(result.startsAt))
  const line = result.pricing.lines[0]
  const email = result.email ?? ''
  return (
    <div className="text-center">
      <span className="mx-auto flex h-14 w-14 items-center justify-center rounded-full bg-brand text-brand-contrast">
        <Icon name={confirmed ? 'check' : 'clock'} className="h-7 w-7" />
      </span>
      <h1 className="mt-5 font-heading text-3xl font-bold">{confirmed ? b.doneConfirmed : b.doneRequested}</h1>
      <p className="mx-auto mt-3 max-w-md text-site-muted">
        {email ? fmt(confirmed ? b.doneConfirmedBody : b.doneRequestedBody, { email, business: businessName }) : null}
      </p>

      <dl className="mx-auto mt-8 max-w-md divide-y divide-site-border rounded-xl border border-site-border bg-site-surface text-left text-sm">
        <Row label={b.steps.service} value={[item.name, ...(line?.options.map((o) => o.label) ?? [])].join(' · ')} />
        <Row label={b.steps.time} value={when} />
        {result.staffName && <Row label={b.steps.provider} value={result.staffName} />}
        <Row label={result.pricing.isEstimate ? b.estimate : b.total} value={formatMoney(result.pricing.totalCents, locale)} />
        <Row label={b.reference} value={<span className="font-mono text-base font-semibold tracking-widest">{result.reference}</span>} />
      </dl>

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
      {result.deposit.cents > 0 && result.deposit.collection === 'later' && (
        <p className="mx-auto mt-6 max-w-md text-sm text-site-muted">{fmt(b.depositLater, { business: businessName })}</p>
      )}

      <div className="mt-8 flex flex-col justify-center gap-3 sm:flex-row">
        <a href={`/booking/${result.manageToken}/calendar`} className={siteButtonClasses('solid')}>
          <Icon name="calendar" className="h-4 w-4" />
          {b.addToCalendar}
        </a>
        <a href={`/booking/${result.manageToken}`} className={siteButtonClasses('outline')}>{b.viewBooking}</a>
      </div>
      <a href="/book" className="mt-6 inline-block text-sm font-semibold text-brand">{b.bookAnother}</a>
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
