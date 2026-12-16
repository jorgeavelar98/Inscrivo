'use client'

import { useCallback, useState } from 'react'
import { getMoveTimes, rescheduleMyBooking } from '@/lib/booking/customer-actions'
import type { CustomerKey } from '@/lib/booking/customer'
import { useTranslation } from '@/lib/i18n/provider'
import { fmt } from '@/lib/i18n/locale'
import { formatDateTime } from '@/lib/time'
import { useNavigation } from '@/components/ui/navigation'
import { Spinner } from '@/components/ui/Spinner'
import { cx } from '@/components/ui/cx'
import { SiteLink } from '@/components/site/SiteLink'
import { SiteAlert, siteButtonClasses } from '@/components/site/primitives'
import { TimePicker, type LoadTimes, type TimeWindow } from './TimePicker'
import { ChoiceCard } from './parts'
import { useBookingChange } from './useBookingChange'

/**
 * Moving an appointment to another open time (the manage link, or /account): who it's with
 * (its own provider, or anyone when someone else offers the service too), a day and a time,
 * then one tap. Times come from the server by /book's rules for the visit as booked.
 */
export function RescheduleFlow({ businessId, bookingKey, version, window: w, current, own, canAnyone, backHref }: {
  businessId: string
  bookingKey: CustomerKey
  version: number
  window: TimeWindow
  /** Its time now */
  current: string
  /** Its provider's name while they're still active; null moves it to anyone */
  own: string | null
  canAnyone: boolean
  backHref: string
}) {
  const { m, locale } = useTranslation()
  const t = m.manage
  const { navigate } = useNavigation()
  const [anyone, setAnyone] = useState(!own)
  const [slot, setSlot] = useState<{ start: string } | null>(null)
  const { run, busy, error, clearError } = useBookingChange()
  // A new value loads the times again (a time someone took meanwhile, a booking that moved on)
  const [round, setRound] = useState(0)

  const load = useCallback<LoadTimes>((from, to) => getMoveTimes({ businessId, key: bookingKey, anyone, from, to }), [businessId, bookingKey, anyone])

  async function move() {
    if (!slot) return
    // `version` is the booking as the page last read it: after a refusal that reads it again
    // (refusalRecovery), the next try carries the new one
    const res = await run(() => rescheduleMyBooking({ businessId, key: bookingKey, expectedVersion: version, anyone, start: slot.start }), {
      onRefused: (recovery) => {
        if (!recovery) return
        setSlot(null)
        setRound((r) => r + 1)
      },
    })
    if (res.ok) navigate(`${backHref}?notice=moved`, { replace: true })
  }

  const when = (iso: string) => formatDateTime(iso, w.timezone, locale)
  return (
    <div>
      <h1 className="font-heading text-3xl font-bold">{t.changeTimeTitle}</h1>
      <p className="mt-2 text-sm text-site-muted">{fmt(t.currentTime, { when: when(current) })}</p>
      {own && canAnyone && (
        <div className="mt-6 grid gap-2 sm:grid-cols-2">
          <ChoiceCard selected={!anyone} onClick={() => { setAnyone(false); setSlot(null) }}>
            <span className="font-semibold">{fmt(t.withProvider, { name: own })}</span>
          </ChoiceCard>
          <ChoiceCard selected={anyone} onClick={() => { setAnyone(true); setSlot(null) }}>
            <span className="font-semibold">{t.anyone}</span>
          </ChoiceCard>
        </div>
      )}
      <div className="mt-6">
        <TimePicker
          initialDate={null}
          window={w}
          load={load}
          queryKey={`${anyone}|${round}`}
          slot={slot}
          onPick={(s) => { setSlot(s); clearError() }}
        />
      </div>
      <SiteAlert className="mt-6">{error}</SiteAlert>
      <div className="mt-8 flex flex-col gap-3 sm:flex-row sm:items-center">
        <button type="button" onClick={move} disabled={!slot || busy} className={cx(siteButtonClasses('solid'), (!slot || busy) && 'opacity-60')}>
          {busy && <Spinner className="h-4 w-4" />}
          {slot ? fmt(t.moveTo, { when: when(slot.start) }) : t.changeTime}
        </button>
        <SiteLink href={backHref} className="text-center text-sm font-semibold text-brand">{t.back}</SiteLink>
      </div>
    </div>
  )
}
