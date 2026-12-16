'use client'

import { useEffect, useMemo, useRef, useState } from 'react'
import { useTranslation } from '@/lib/i18n/provider'
import { fmt } from '@/lib/i18n/locale'
import { addDays, formatTime } from '@/lib/time'
import type { ActionResult } from '@/lib/actions'
import type { DayAvailability } from '@/lib/booking/flow-actions'
import { cx } from '@/components/ui/cx'
import { Icon } from '@/components/ui/Icon'
import { Spinner } from '@/components/ui/Spinner'
import { WEEK, dayChip } from './shared'
import { StepTitle } from './parts'

export interface TimeWindow {
  /** The business's today and last bookable day (local dates), and its time zone */
  today: string
  lastDay: string
  timezone: string
}

/** Open times between two local dates (a week at a time), from the server */
export type LoadTimes = (from: string, to: string) => Promise<ActionResult<{ days: DayAvailability[] }>>

/**
 * A week of days and the chosen day's open times: /book's time step, and moving a booking. `load`
 * is the server action for the times; a new `queryKey` (another service, provider…) loads again.
 */
export function TimePicker({ initialDate, window: w, load, queryKey: baseKey, slot, onPick, title }: {
  initialDate: string | null
  window: TimeWindow
  load: LoadTimes
  /** What the times depend on besides the dates */
  queryKey: string
  slot: { start: string } | null
  onPick: (s: { start: string; staffIds: string[] }) => void
  title?: string
}) {
  const { m, locale } = useTranslation()
  const b = m.book
  const data = w
  const [windowStart, setWindowStart] = useState(initialDate && initialDate > data.today ? initialDate : data.today)
  const [loaded, setLoaded] = useState<{ key: string; days: DayAvailability[]; failed: boolean } | null>(null)
  const [date, setDate] = useState<string | null>(initialDate)
  const autoAdvance = useRef(initialDate ? 8 : 0)
  const windowEnd = addDays(windowStart, WEEK - 1) > data.lastDay ? data.lastDay : addDays(windowStart, WEEK - 1)
  const query = useMemo(() => ({ from: windowStart, to: windowEnd }), [windowStart, windowEnd])
  const queryKey = `${baseKey}|${windowStart}|${windowEnd}`
  const loadRef = useRef(load)
  useEffect(() => {
    loadRef.current = load
  })

  useEffect(() => {
    let cancelled = false
    void loadRef.current(query.from, query.to).then((res) => {
      if (cancelled) return
      if (!res.ok) return setLoaded({ key: queryKey, days: [], failed: true })
      const found = res.data.days
      // The first visit skips ahead past empty weeks, up to the booking horizon
      if (!found.some((d) => d.times.length) && query.to < data.lastDay && autoAdvance.current < 8) {
        autoAdvance.current++
        setWindowStart(addDays(query.to, 1))
        return
      }
      autoAdvance.current = 8
      setLoaded({ key: queryKey, days: found, failed: false })
      setDate((current) => (current && found.some((d) => d.date === current && d.times.length) ? current : found.find((d) => d.times.length)?.date ?? null))
    })
    return () => {
      cancelled = true
    }
  }, [query, queryKey, data.lastDay])

  const days = loaded?.key === queryKey ? loaded.days : null
  const failed = loaded?.key === queryKey && loaded.failed
  const day = days?.find((d) => d.date === date) ?? null
  const anyTimes = days?.some((d) => d.times.length) ?? false

  return (
    <div>
      <StepTitle hint={fmt(b.timezoneNote, { tz: data.timezone.replace(/_/g, ' ') })}>{title ?? b.chooseTime}</StepTitle>
      <div className="flex items-center justify-between gap-2">
        <button type="button" aria-label={b.earlier} disabled={windowStart <= data.today} onClick={() => setWindowStart(addDays(windowStart, -WEEK) < data.today ? data.today : addDays(windowStart, -WEEK))} className="rounded-full p-2 text-site-text hover:bg-site-surface disabled:opacity-30">
          <Icon name="chevronLeft" className="h-5 w-5" />
        </button>
        <div className="grid flex-1 grid-cols-7 gap-1.5">
          {Array.from({ length: WEEK }, (_, i) => addDays(windowStart, i)).map((d) => {
            const info = days?.find((x) => x.date === d)
            const open = !!info?.times.length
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
        <button type="button" aria-label={b.later} disabled={windowEnd >= data.lastDay} onClick={() => setWindowStart(addDays(windowEnd, 1))} className="rounded-full p-2 text-site-text hover:bg-site-surface disabled:opacity-30">
          <Icon name="chevronRight" className="h-5 w-5" />
        </button>
      </div>

      <div className="mt-6" aria-live="polite">
        {days === null ? (
          <p className="flex items-center gap-2 text-sm text-site-muted"><Spinner className="h-4 w-4" />{b.loadingTimes}</p>
        ) : failed ? (
          <p className="text-sm text-site-muted">{m.errors.unknown}</p>
        ) : !anyTimes ? (
          <p className="text-sm text-site-muted">{windowEnd >= data.lastDay ? b.noDays : b.noTimes}</p>
        ) : day && day.times.length ? (
          <div className="grid grid-cols-3 gap-2 sm:grid-cols-4">
            {day.times.map((t) => (
              <button
                key={t.start}
                type="button"
                onClick={() => onPick(t)}
                aria-pressed={slot?.start === t.start}
                className={cx(
                  'rounded-xl border px-2 py-2.5 text-sm font-semibold transition',
                  slot?.start === t.start ? 'border-brand bg-brand text-brand-contrast' : 'border-site-border bg-site-bg hover:border-brand',
                )}
              >
                {formatTime(t.start, data.timezone, locale)}
              </button>
            ))}
          </div>
        ) : (
          <p className="text-sm text-site-muted">{b.noTimes}</p>
        )}
      </div>
    </div>
  )
}
