'use client'

import { useState, useTransition } from 'react'
import { useRouter } from 'next/navigation'
import { saveBusinessHours } from '@/lib/hours/actions'
import { DEFAULT_RANGE, MAX_RANGES_PER_DAY, WEEK_ORDER, copyToWeekdays, hoursIssues, type DayHours, type WeekHours } from '@/lib/hours/model'
import { fmt } from '@/lib/i18n/locale'
import { useMessages } from '@/lib/i18n/provider'
import { Button } from '@/components/ui/Button'
import { Card } from '@/components/ui/Card'
import { Input } from '@/components/ui/Field'
import { Switch } from '@/components/ui/Form'
import { Icon } from '@/components/ui/Icon'
import { useToast } from '@/components/ui/Toast'

/** The weekly opening hours: each day open or closed, with up to 4 ranges (gaps are breaks). */
export function HoursEditor({ businessId, initial, timezone }: { businessId: string; initial: WeekHours; timezone: string }) {
  const m = useMessages()
  const toast = useToast()
  const router = useRouter()
  const [week, setWeek] = useState(initial)
  const [pending, start] = useTransition()
  const issues = hoursIssues(week)
  const dirty = JSON.stringify(week) !== JSON.stringify(initial)

  const setDay = (weekday: number, update: (day: DayHours) => DayHours) => setWeek((w) => w.map((d, i) => (i === weekday ? update(d) : d)))

  function save(e: React.FormEvent) {
    e.preventDefault()
    start(async () => {
      const result = await saveBusinessHours({ businessId, week })
      if (result.ok) {
        toast(m.common.saved)
        router.refresh()
      } else {
        toast(m.errors[result.error], 'danger')
      }
    })
  }

  return (
    <Card className="p-6 sm:p-8">
      <form onSubmit={save} noValidate>
        <div className="mb-6">
          <h2 className="font-bold text-primary">{m.hours.weeklyTitle}</h2>
          <p className="mt-1 text-sm text-muted">{m.hours.weeklyHint}</p>
          <p className="mt-1 text-xs text-muted">{fmt(m.hours.timezone, { tz: timezone.replace(/_/g, ' ') })}</p>
        </div>
        <ul className="divide-y divide-border">
          {WEEK_ORDER.map((weekday) => {
            const day = week[weekday]
            const dayName = m.common.weekdays[weekday]
            const dayIssue = issues.get(weekday)?.get(-1)
            return (
              <li key={weekday} className="grid gap-3 py-4 first:pt-0 last:pb-0 md:grid-cols-[11rem_1fr] md:gap-6">
                <div className="md:pt-2">
                  <Switch
                    checked={day.open}
                    onCheckedChange={(open) => setDay(weekday, (d) => ({ open, ranges: open && !d.ranges.length ? [{ ...DEFAULT_RANGE }] : d.ranges }))}
                    label={dayName}
                    description={day.open ? undefined : m.hours.closedDay}
                  />
                </div>
                {day.open && (
                  <div className="flex flex-col gap-2">
                    {day.ranges.map((range, index) => {
                      const issue = issues.get(weekday)?.get(index)
                      return (
                        <div key={index}>
                          <div className="flex items-center gap-2">
                            <Input
                              type="time"
                              aria-label={`${dayName} · ${m.hours.opens}`}
                              value={range.start}
                              invalid={Boolean(issue)}
                              onChange={(e) => setDay(weekday, (d) => ({ ...d, ranges: d.ranges.map((r, i) => (i === index ? { ...r, start: e.target.value } : r)) }))}
                              className="w-32"
                            />
                            <span aria-hidden="true" className="text-muted">–</span>
                            <Input
                              type="time"
                              aria-label={`${dayName} · ${m.hours.closes}`}
                              value={range.end}
                              invalid={Boolean(issue)}
                              onChange={(e) => setDay(weekday, (d) => ({ ...d, ranges: d.ranges.map((r, i) => (i === index ? { ...r, end: e.target.value } : r)) }))}
                              className="w-32"
                            />
                            <button
                              type="button"
                              className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-muted transition-colors hover:bg-danger-soft hover:text-danger focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent disabled:opacity-40 pointer-coarse:h-10 pointer-coarse:w-10"
                              aria-label={fmt(m.hours.removeRange, { day: dayName, n: index + 1 })}
                              onClick={() => setDay(weekday, (d) => ({ open: d.ranges.length > 1, ranges: d.ranges.filter((_, i) => i !== index) }))}
                            >
                              <Icon name="trash" className="h-4 w-4" />
                            </button>
                          </div>
                          {issue && <p className="mt-1 text-xs font-medium text-danger">{m.hours.issues[issue]}</p>}
                        </div>
                      )
                    })}
                    {dayIssue && <p className="text-xs font-medium text-danger">{m.hours.issues[dayIssue]}</p>}
                    <div className="flex flex-wrap gap-2">
                      {day.ranges.length < MAX_RANGES_PER_DAY && (
                        <Button variant="subtle" size="xs" onClick={() => setDay(weekday, (d) => ({ ...d, ranges: [...d.ranges, nextRange(d)] }))}>
                          <Icon name="plus" className="h-3.5 w-3.5" />
                          {m.hours.addRange}
                        </Button>
                      )}
                      <Button
                        variant="subtle"
                        size="xs"
                        onClick={() => {
                          setWeek((w) => copyToWeekdays(w, weekday))
                          toast(m.hours.copied)
                        }}
                      >
                        <Icon name="copy" className="h-3.5 w-3.5" />
                        {m.hours.copyToWeekdays}
                      </Button>
                    </div>
                  </div>
                )}
              </li>
            )
          })}
        </ul>
        <div className="sticky bottom-4 mt-6 flex justify-end">
          <Button type="submit" variant="dark" size="lg" disabled={pending || !dirty || issues.size > 0} className="shadow-xl">
            {pending ? m.common.saving : m.common.save}
          </Button>
        </div>
      </form>
    </Card>
  )
}

/** A new range an hour after the day's last one ends, for the common "back after lunch" case. */
function nextRange(day: DayHours) {
  const last = day.ranges.at(-1)
  if (!last) return { ...DEFAULT_RANGE }
  const [h, mi] = last.end.split(':').map(Number)
  if (h >= 22 || (h === 0 && mi === 0)) return { start: '', end: '' }
  const pad = (n: number) => String(n).padStart(2, '0')
  return { start: `${pad(h + 1)}:${pad(mi)}`, end: `${pad(Math.min(h + 4, 23))}:${pad(mi)}` }
}
