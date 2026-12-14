'use client'

import { useState, useTransition } from 'react'
import { useRouter } from 'next/navigation'
import type { ActionResult } from '@/lib/actions'
import { DEFAULT_RANGE, MAX_RANGES_PER_DAY, WEEK_ORDER, copyToWeekdays, hoursIssues, normalizeWeek, type DayHours, type WeekHours } from '@/lib/hours/model'
import { fmt } from '@/lib/i18n/locale'
import { useMessages } from '@/lib/i18n/provider'
import { Button } from '@/components/ui/Button'
import { Card } from '@/components/ui/Card'
import { Input } from '@/components/ui/Field'
import { Switch } from '@/components/ui/Form'
import { Icon } from '@/components/ui/Icon'
import { IconButton } from '@/components/ui/IconButton'
import { useToast } from '@/components/ui/Toast'
import { SaveBar } from '@/components/dashboard/SaveBar'

export interface HoursEditorProps {
  initial: WeekHours
  timezone: string
  title: string
  hint: string
  /** Saves the week, or null for "same as the business's hours" (only with `inherit`) */
  save: (week: WeekHours | null) => Promise<ActionResult<unknown>>
  /** Offer "same as the business's hours" (staff); `initial` is then the week to start editing from */
  inherit?: { initial: boolean; label: string; hint: string }
}

/** A weekly schedule: each day open or closed, with up to 4 ranges (gaps are breaks). */
export function HoursEditor({ initial, timezone, title, hint, save: saveWeek, inherit }: HoursEditorProps) {
  const m = useMessages()
  const toast = useToast()
  const router = useRouter()
  const [week, setWeek] = useState(initial)
  const [inheriting, setInheriting] = useState(inherit?.initial ?? false)
  const [pending, start] = useTransition()
  const issues = inheriting ? new Map<number, Map<number, never>>() : hoursIssues(week)
  // Compared as saved: range order and a closed day's hidden ranges don't count as changes
  const dirty =
    inheriting !== (inherit?.initial ?? false) || (!inheriting && JSON.stringify(normalizeWeek(week)) !== JSON.stringify(normalizeWeek(initial)))

  const setDay = (weekday: number, update: (day: DayHours) => DayHours) => setWeek((w) => w.map((d, i) => (i === weekday ? update(d) : d)))

  function save(e: React.FormEvent) {
    e.preventDefault()
    start(async () => {
      const result = await saveWeek(inheriting ? null : normalizeWeek(week))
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
          <h2 className="font-bold text-primary">{title}</h2>
          <p className="mt-1 text-sm text-muted">{hint}</p>
          <p className="mt-1 text-xs text-muted">{fmt(m.hours.timezone, { tz: timezone.replace(/_/g, ' ') })}</p>
        </div>
        {inherit && (
          <div className="mb-6 rounded-xl border border-border p-4">
            <Switch checked={inheriting} onCheckedChange={setInheriting} label={inherit.label} description={inherit.hint} />
          </div>
        )}
        {!inheriting && <ul className="divide-y divide-border">
          {WEEK_ORDER.map((weekday) => {
            const day = week[weekday]
            const dayName = m.common.weekdays[weekday]
            const dayIssue = issues.get(weekday)?.get(-1)
            return (
              <li key={weekday} className="grid grid-cols-1 gap-3 py-4 first:pt-0 last:pb-0 md:grid-cols-[11rem_minmax(0,1fr)] md:gap-6">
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
                              className="min-w-0 flex-1 sm:w-32 sm:flex-none"
                            />
                            <span aria-hidden="true" className="text-muted">–</span>
                            <Input
                              type="time"
                              aria-label={`${dayName} · ${m.hours.closes}`}
                              value={range.end}
                              invalid={Boolean(issue)}
                              onChange={(e) => setDay(weekday, (d) => ({ ...d, ranges: d.ranges.map((r, i) => (i === index ? { ...r, end: e.target.value } : r)) }))}
                              className="min-w-0 flex-1 sm:w-32 sm:flex-none"
                            />
                            <IconButton
                              icon="trash"
                              tone="danger"
                              label={fmt(m.hours.removeRange, { day: dayName, n: index + 1 })}
                              onClick={() => setDay(weekday, (d) => ({ open: d.ranges.length > 1, ranges: d.ranges.filter((_, i) => i !== index) }))}
                            />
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
        </ul>}
        <SaveBar pending={pending} disabled={!dirty || issues.size > 0} onDiscard={dirty ? () => { setWeek(initial); setInheriting(inherit?.initial ?? false) } : undefined} />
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
