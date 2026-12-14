'use client'

import { useState, useTransition } from 'react'
import { useRouter } from 'next/navigation'
import { addClosure, removeClosure } from '@/lib/hours/actions'
import { WEEKDAYS, WEEK_ORDER, type Closure } from '@/lib/hours/model'
import { savePickupRules, savePickupWindows } from '@/lib/pickup/actions'
import {
  MAX_CAPACITY, MAX_HORIZON_DAYS, MAX_WINDOWS, leadTimeMinutes, leadTimeParts, sortWindows, windowIssues,
  type PickupRules, type PickupWindowDraft,
} from '@/lib/pickup/model'
import { fmt } from '@/lib/i18n/locale'
import { useMessages } from '@/lib/i18n/provider'
import { ClosuresEditor } from '@/components/dashboard/ClosuresEditor'
import { SaveBar } from '@/components/dashboard/SaveBar'
import { Button } from '@/components/ui/Button'
import { Card } from '@/components/ui/Card'
import { Input } from '@/components/ui/Field'
import { FormField, FormSection } from '@/components/ui/Form'
import { Icon } from '@/components/ui/Icon'
import { IconButton } from '@/components/ui/IconButton'
import { Select } from '@/components/ui/Select'
import { useToast } from '@/components/ui/Toast'

interface Props {
  businessId: string
  timezone: string
  today: string
  windows: PickupWindowDraft[]
  rules: PickupRules
  closures: Closure[]
}

/** The Pickup times page: weekly windows, ordering rules, and the business's closed days. */
export function PickupEditors({ businessId, timezone, today, windows, rules, closures }: Props) {
  const m = useMessages()
  return (
    <div className="space-y-8">
      <WindowsEditor businessId={businessId} timezone={timezone} initial={windows} />
      <RulesEditor businessId={businessId} initial={rules} />
      <div>
        <p className="mb-3 text-sm text-muted">{m.pickup.closuresNote}</p>
        <ClosuresEditor closures={closures} today={today}
          add={(closure) => addClosure({ businessId, closure })} remove={(id) => removeClosure({ businessId, id })} />
      </div>
    </div>
  )
}

type Row = PickupWindowDraft & { key: string }
let nextKey = 0
const withKey = (w: PickupWindowDraft): Row => ({ ...w, key: w.id ?? `new-${nextKey++}` })
const strip = (rows: Row[]): PickupWindowDraft[] => sortWindows(rows).map(({ key: _key, ...w }) => (void _key, w))

function WindowsEditor({ businessId, timezone, initial }: { businessId: string; timezone: string; initial: PickupWindowDraft[] }) {
  const m = useMessages()
  const p = m.pickup
  const toast = useToast()
  const router = useRouter()
  const [rows, setRows] = useState(() => initial.map(withKey))
  const [pending, start] = useTransition()
  const issues = windowIssues(rows)
  const dirty = JSON.stringify(strip(rows)) !== JSON.stringify(sortWindows(initial))
  const update = (key: string, patch: Partial<PickupWindowDraft>) => setRows((rs) => rs.map((r) => (r.key === key ? { ...r, ...patch } : r)))

  function addFor(weekday: number) {
    const same = rows.filter((r) => r.weekday === weekday)
    const last = same.at(-1)
    setRows((rs) => [...rs, withKey({ id: null, weekday, start: last ? last.end : '10:00', end: last ? '' : '12:00', capacity: last?.capacity ?? null })])
  }

  function copyToWeekdays(from: number) {
    const source = rows.filter((r) => r.weekday === from)
    setRows((rs) => [
      ...rs.filter((r) => r.weekday === from || !(WEEKDAYS as readonly number[]).includes(r.weekday)),
      ...WEEKDAYS.filter((d) => d !== from).flatMap((weekday) => {
        // Keep the ids of windows already on that day, so their orders stay attached
        const existing = rs.filter((r) => r.weekday === weekday)
        return source.map((s, i) => withKey({ id: existing[i]?.id ?? null, weekday, start: s.start, end: s.end, capacity: s.capacity }))
      }),
    ])
    toast(p.copied)
  }

  function save(e: React.FormEvent) {
    e.preventDefault()
    start(async () => {
      const result = await savePickupWindows({ businessId, windows: strip(rows) })
      if (result.ok) {
        toast(m.common.saved)
        router.refresh()
      } else toast(m.errors[result.error], 'danger')
    })
  }

  return (
    <Card className="p-6 sm:p-8">
      <form onSubmit={save} noValidate>
        <div className="mb-6">
          <h2 className="font-bold text-primary">{p.windowsTitle}</h2>
          <p className="mt-1 text-sm text-muted">{p.windowsHint}</p>
          <p className="mt-1 text-xs text-muted">{fmt(m.hours.timezone, { tz: timezone.replace(/_/g, ' ') })}</p>
        </div>
        {rows.length === 0 && <p className="mb-4 rounded-xl bg-surface px-4 py-3 text-sm text-muted">{p.empty}</p>}
        <ul className="divide-y divide-border">
          {WEEK_ORDER.map((weekday) => {
            const dayName = m.common.weekdays[weekday]
            const dayRows = sortWindows(rows.filter((r) => r.weekday === weekday))
            return (
              <li key={weekday} className="grid gap-3 py-4 first:pt-0 last:pb-0 md:grid-cols-[11rem_1fr] md:gap-6">
                <p className="font-semibold text-foreground md:pt-2">{dayName}</p>
                <div className="flex flex-col gap-2">
                  {dayRows.map((row) => {
                    const issue = issues.get(rows.indexOf(row))
                    return (
                      <div key={row.key}>
                        <div className="flex flex-wrap items-center gap-2">
                          <Input type="time" aria-label={`${dayName} · ${p.starts}`} value={row.start} invalid={Boolean(issue)}
                            onChange={(e) => update(row.key, { start: e.target.value })} className="w-32" />
                          <span aria-hidden="true" className="text-muted">–</span>
                          <Input type="time" aria-label={`${dayName} · ${p.ends}`} value={row.end} invalid={Boolean(issue)}
                            onChange={(e) => update(row.key, { end: e.target.value })} className="w-32" />
                          <Input type="number" min={1} max={MAX_CAPACITY} inputMode="numeric" placeholder={p.unlimited}
                            aria-label={`${dayName} ${row.start} · ${p.capacity}`} value={row.capacity ?? ''}
                            onChange={(e) => update(row.key, { capacity: e.target.value ? Math.max(1, Math.min(MAX_CAPACITY, Math.round(Number(e.target.value)))) : null })}
                            className="w-28" />
                          <span className="text-xs text-muted">{p.capacity}</span>
                          <IconButton icon="trash" tone="danger" label={fmt(p.removeWindow, { day: dayName, time: row.start })}
                            onClick={() => setRows((rs) => rs.filter((r) => r.key !== row.key))} />
                        </div>
                        {issue && <p className="mt-1 text-xs font-medium text-danger">{p.issues[issue]}</p>}
                      </div>
                    )
                  })}
                  <div className="flex flex-wrap gap-2">
                    {rows.length < MAX_WINDOWS && (
                      <Button variant="subtle" size="xs" onClick={() => addFor(weekday)} aria-label={fmt(p.addFor, { day: dayName })}>
                        <Icon name="plus" className="h-3.5 w-3.5" />
                        {p.addWindow}
                      </Button>
                    )}
                    {dayRows.length > 0 && (
                      <Button variant="subtle" size="xs" onClick={() => copyToWeekdays(weekday)}>
                        <Icon name="copy" className="h-3.5 w-3.5" />
                        {p.copyToWeekdays}
                      </Button>
                    )}
                  </div>
                </div>
              </li>
            )
          })}
        </ul>
        <SaveBar pending={pending} disabled={!dirty || issues.size > 0} onDiscard={dirty ? () => setRows(initial.map(withKey)) : undefined} />
      </form>
    </Card>
  )
}

function RulesEditor({ businessId, initial }: { businessId: string; initial: PickupRules }) {
  const m = useMessages()
  const p = m.pickup
  const toast = useToast()
  const router = useRouter()
  const startParts = leadTimeParts(initial.preorderLeadTimeMin)
  const [lead, setLead] = useState(String(startParts.value))
  const [unit, setUnit] = useState<'hours' | 'days'>(startParts.unit)
  const [horizon, setHorizon] = useState(String(initial.preorderMaxDaysAhead))
  const [pending, start] = useTransition()
  const leadMin = leadTimeMinutes(Number(lead || 0), unit)
  const days = Math.round(Number(horizon || 0))
  const leadInvalid = !Number.isFinite(leadMin) || leadMin < 0 || leadMin > 60 * 24 * 30
  const horizonInvalid = !Number.isFinite(days) || days < 1 || days > MAX_HORIZON_DAYS
  const dirty = leadMin !== initial.preorderLeadTimeMin || days !== initial.preorderMaxDaysAhead

  function reset() {
    setLead(String(startParts.value))
    setUnit(startParts.unit)
    setHorizon(String(initial.preorderMaxDaysAhead))
  }

  function save(e: React.FormEvent) {
    e.preventDefault()
    start(async () => {
      const result = await savePickupRules({ businessId, rules: { preorderLeadTimeMin: leadMin, preorderMaxDaysAhead: days } })
      if (result.ok) {
        toast(m.common.saved)
        router.refresh()
      } else toast(m.errors[result.error], 'danger')
    })
  }

  return (
    <Card className="p-6 sm:p-8">
      <form onSubmit={save} noValidate>
        <FormSection title={p.rulesTitle} description={p.rulesHint}>
          <FormField label={p.leadTime} hint={p.leadTimeHint} error={leadInvalid ? m.common.checkField : null}>
            {(f) => (
              <div className="flex items-center gap-2">
                <Input {...f} type="number" min={0} step={unit === 'days' ? 1 : 0.5} inputMode="decimal" className="w-28" value={lead} onChange={(e) => setLead(e.target.value)} />
                <Select aria-label={p.leadTime} value={unit} onChange={setUnit} options={[{ value: 'hours', label: p.hours }, { value: 'days', label: p.days }]} />
              </div>
            )}
          </FormField>
          <FormField label={p.horizon} hint={p.horizonHint} error={horizonInvalid ? m.common.checkField : null}>
            {(f) => <Input {...f} type="number" min={1} max={MAX_HORIZON_DAYS} inputMode="numeric" className="w-28" value={horizon} onChange={(e) => setHorizon(e.target.value)} />}
          </FormField>
        </FormSection>
        <SaveBar pending={pending} disabled={!dirty || leadInvalid || horizonInvalid} onDiscard={dirty ? reset : undefined} />
      </form>
    </Card>
  )
}
