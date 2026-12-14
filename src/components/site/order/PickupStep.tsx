'use client'

import { useEffect, useMemo, useRef, useState } from 'react'
import { useTranslation } from '@/lib/i18n/provider'
import { fmt } from '@/lib/i18n/locale'
import { addDays, formatTime } from '@/lib/time'
import { getPickupOptions, type PickupDay } from '@/lib/booking/order-actions'
import type { OrderFlowData } from '@/lib/booking/public'
import { cx } from '@/components/ui/cx'
import { Icon } from '@/components/ui/Icon'
import { Spinner } from '@/components/ui/Spinner'
import { StepTitle } from '../booking/parts'
import { WEEK, dayChip } from '../booking/shared'

export interface PickupChoice {
  windowId: string
  date: string
  start: string
  end: string
}

/** A week of days with pickup windows, then the day's windows with places left. */
export function PickupStep({ data, itemIds, leadTimeMin, initialDate, choice, onPick }: {
  data: OrderFlowData
  itemIds: string[]
  leadTimeMin: number
  initialDate: string | null
  choice: PickupChoice | null
  onPick: (c: PickupChoice) => void
}) {
  const { m, locale } = useTranslation()
  const o = m.order
  const [windowStart, setWindowStart] = useState(initialDate && initialDate > data.today ? initialDate : data.today)
  const [loaded, setLoaded] = useState<{ key: string; days: PickupDay[]; failed: boolean } | null>(null)
  const [date, setDate] = useState<string | null>(initialDate ?? choice?.date ?? null)
  // The first visit skips ahead past empty weeks (a long lead time), up to the horizon
  const autoAdvance = useRef(initialDate || choice ? 30 : 0)
  const windowEnd = addDays(windowStart, WEEK - 1) > data.lastDay ? data.lastDay : addDays(windowStart, WEEK - 1)
  const query = useMemo(() => ({ businessId: data.businessId, itemIds, from: windowStart, to: windowEnd }), [data.businessId, itemIds, windowStart, windowEnd])
  const queryKey = JSON.stringify(query)

  useEffect(() => {
    let cancelled = false
    void getPickupOptions(query).then((res) => {
      if (cancelled) return
      if (!res.ok) return setLoaded({ key: queryKey, days: [], failed: true })
      const found = res.data.days
      if (!found.length && query.to < data.lastDay && autoAdvance.current < 30) {
        autoAdvance.current++
        setWindowStart(addDays(query.to, 1))
        return
      }
      autoAdvance.current = 30
      setLoaded({ key: queryKey, days: found, failed: false })
      setDate((current) => (current && found.some((d) => d.date === current) ? current : found[0]?.date ?? null))
    })
    return () => {
      cancelled = true
    }
  }, [query, queryKey, data.lastDay])

  const days = loaded?.key === queryKey ? loaded.days : null
  const failed = loaded?.key === queryKey && loaded.failed
  const day = days?.find((d) => d.date === date) ?? null
  const leadDays = leadTimeMin / 1440
  const hours = Math.round((leadTimeMin / 60) * 10) / 10
  const lead = leadTimeMin % 1440 === 0 && leadTimeMin > 0 ? (leadDays === 1 ? o.day : fmt(o.days, { n: leadDays })) : hours === 1 ? o.hour : fmt(o.hours, { n: hours })

  return (
    <div>
      <StepTitle hint={fmt(o.pickupNote, { time: lead, tz: data.timezone.replace(/_/g, ' ') })}>{o.choosePickup}</StepTitle>
      <div className="flex items-center justify-between gap-2">
        <button type="button" aria-label={m.book.earlier} disabled={windowStart <= data.today} onClick={() => setWindowStart(addDays(windowStart, -WEEK) < data.today ? data.today : addDays(windowStart, -WEEK))} className="rounded-full p-2 text-site-text hover:bg-site-surface disabled:opacity-30">
          <Icon name="chevronLeft" className="h-5 w-5" />
        </button>
        <div className="grid flex-1 grid-cols-7 gap-1.5">
          {Array.from({ length: WEEK }, (_, i) => addDays(windowStart, i)).map((d) => {
            const open = !!days?.some((x) => x.date === d)
            const chip = dayChip(d, locale)
            return (
              <button
                key={d}
                type="button"
                disabled={!open}
                onClick={() => setDate(d)}
                aria-pressed={date === d}
                className={cx(
                  'flex flex-col items-center rounded-xl border px-1 py-2 text-xs transition disabled:cursor-not-allowed disabled:opacity-35',
                  date === d ? 'border-brand bg-brand text-brand-contrast' : 'border-site-border bg-site-bg hover:border-brand',
                  d > data.lastDay && 'invisible',
                )}
              >
                <span className="uppercase">{chip.weekday}</span>
                <span className="text-lg font-semibold leading-tight">{chip.day}</span>
                <span className="opacity-80">{chip.month}</span>
              </button>
            )
          })}
        </div>
        <button type="button" aria-label={m.book.later} disabled={windowEnd >= data.lastDay} onClick={() => setWindowStart(addDays(windowEnd, 1))} className="rounded-full p-2 text-site-text hover:bg-site-surface disabled:opacity-30">
          <Icon name="chevronRight" className="h-5 w-5" />
        </button>
      </div>

      <div className="mt-6" aria-live="polite">
        {days === null ? (
          <p className="flex items-center gap-2 text-sm text-site-muted"><Spinner className="h-4 w-4" />{o.loadingTimes}</p>
        ) : failed ? (
          <p className="text-sm text-site-muted">{m.errors.unknown}</p>
        ) : !days.length ? (
          <p className="text-sm text-site-muted">{windowEnd >= data.lastDay ? o.noDays : o.noTimes}</p>
        ) : day ? (
          <div className="grid gap-2 sm:grid-cols-2">
            {day.windows.map((w) => {
              const on = choice?.windowId === w.windowId && choice.date === day.date
              return (
                <button
                  key={w.windowId}
                  type="button"
                  onClick={() => onPick({ windowId: w.windowId, date: day.date, start: w.start, end: w.end })}
                  aria-pressed={on}
                  className={cx(
                    'flex items-center justify-between gap-3 rounded-xl border px-4 py-3 text-left text-sm font-semibold transition',
                    on ? 'border-brand bg-brand text-brand-contrast' : 'border-site-border bg-site-bg hover:border-brand',
                  )}
                >
                  <span>{formatTime(w.start, data.timezone, locale)} – {formatTime(w.end, data.timezone, locale)}</span>
                  {w.remaining !== null && <span className={cx('text-xs font-medium', on ? 'opacity-90' : 'text-site-muted')}>{fmt(o.left, { n: w.remaining })}</span>}
                </button>
              )
            })}
          </div>
        ) : (
          <p className="text-sm text-site-muted">{o.noTimes}</p>
        )}
      </div>
    </div>
  )
}
