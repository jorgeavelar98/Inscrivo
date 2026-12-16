'use client'

import { useState } from 'react'
import { cancelMyBooking } from '@/lib/booking/customer-actions'
import type { CustomerKey } from '@/lib/booking/customer'
import { useTranslation } from '@/lib/i18n/provider'
import { useNavigation } from '@/components/ui/navigation'
import { Spinner } from '@/components/ui/Spinner'
import { SiteAlert, SiteButtonLink, siteButtonClasses } from '@/components/site/primitives'
import { cx } from '@/components/ui/cx'
import { useBookingChange } from './useBookingChange'

export interface CancelOffer {
  /** A request the business hadn't answered */
  withdraw: boolean
  /** The refund the server planned; sent back so the action refuses if the rules give another now */
  refundCents: number
  /** What canceling means for the money, one sentence each (built on the server) */
  lines: string[]
}

/**
 * The customer's own changes on their booking's page (the manage link, or /account): cancel or
 * withdraw, with what it means for their deposit, after a confirm step. `version` is the booking
 * the page showed; anything since refuses the change, and the page is read again.
 */
export function CustomerBookingActions({ businessId, bookingKey, version, order, cancel, rescheduleHref, doneHref }: {
  businessId: string
  bookingKey: CustomerKey
  version: number
  order: boolean
  cancel: CancelOffer | null
  rescheduleHref: string | null
  /** The page to show once canceled (with its notice) */
  doneHref: string
}) {
  const { m } = useTranslation()
  const t = m.manage
  const { navigate } = useNavigation()
  const [confirming, setConfirming] = useState(false)
  const { run, busy, error } = useBookingChange()

  async function confirmCancel() {
    if (!cancel) return
    const res = await run(() => cancelMyBooking({ businessId, key: bookingKey, expectedVersion: version, refundCents: cancel.refundCents }))
    if (res.ok) return navigate(`${doneHref}?notice=${cancel.withdraw ? 'withdrawn' : 'canceled'}`, { replace: true })
    setConfirming(false)
  }

  const label = cancel?.withdraw ? t.withdraw : order ? t.cancelOrder : t.cancel
  return (
    <div className="mt-6">
      {!confirming && (rescheduleHref || cancel) && (
        <div className="flex flex-col gap-3 sm:flex-row">
          {rescheduleHref && (
            <SiteButtonLink href={rescheduleHref} variant="outline">
              {t.changeTime}
            </SiteButtonLink>
          )}
          {cancel && (
            <button type="button" onClick={() => setConfirming(true)} className={siteButtonClasses('outline')}>
              {label}
            </button>
          )}
        </div>
      )}
      {cancel && confirming && (
        <div className="rounded-site border border-site-border bg-site-surface p-4 text-sm">
          <p className="font-semibold">{cancel.withdraw ? t.confirmWithdraw : order ? t.confirmCancelOrder : t.confirmCancel}</p>
          {cancel.lines.map((line) => (
            <p key={line} className="mt-2 text-site-muted">{line}</p>
          ))}
          <div className="mt-4 flex flex-wrap gap-2">
            <button type="button" onClick={confirmCancel} disabled={busy} className={cx(siteButtonClasses('outline'), busy && 'opacity-60')}>
              {busy && <Spinner className="h-4 w-4" />}
              {label}
            </button>
            <button type="button" onClick={() => setConfirming(false)} disabled={busy} className={siteButtonClasses('solid')}>{t.keep}</button>
          </div>
        </div>
      )}
      <SiteAlert className="mt-4">{error}</SiteAlert>
    </div>
  )
}
