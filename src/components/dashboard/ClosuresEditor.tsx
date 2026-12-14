'use client'

import { useState } from 'react'
import type { ActionResult } from '@/lib/actions'
import { MAX_REASON_LENGTH, type Closure } from '@/lib/hours/model'
import { fmt } from '@/lib/i18n/locale'
import { useTranslation } from '@/lib/i18n/provider'
import { formatDayRange } from '@/lib/time'
import { useActionRunner } from '@/components/dashboard/useActionRunner'
import { Button } from '@/components/ui/Button'
import { Card } from '@/components/ui/Card'
import { Input } from '@/components/ui/Field'
import { FormField, FormSection } from '@/components/ui/Form'
import { Icon } from '@/components/ui/Icon'
import { IconButton } from '@/components/ui/IconButton'

export interface ClosuresEditorProps {
  closures: Closure[]
  today: string
  add: (closure: { from: string; to: string; reason: string }) => Promise<ActionResult<unknown>>
  remove: (id: string) => Promise<ActionResult<unknown>>
  /** Title, hint and empty text; the business's closures by default */
  labels?: { title: string; hint: string; empty: string }
}

/** Upcoming whole days off (a business closure, or a staff member's time off): a list with remove, and a form to add one. */
export function ClosuresEditor({ closures, today, add: addOne, remove, labels }: ClosuresEditorProps) {
  const { m, locale } = useTranslation()
  const { run, pending } = useActionRunner()
  const [from, setFrom] = useState('')
  const [to, setTo] = useState('')
  const [reason, setReason] = useState('')
  const [error, setError] = useState<'order' | 'tooLong' | null>(null)
  const lastDay = to || from

  function add(e: React.FormEvent) {
    e.preventDefault()
    if (!from) return
    if (lastDay < from) return setError('order')
    setError(null)
    run(() => addOne({ from, to: lastDay, reason }), {
      success: m.hours.closureAdded,
      onSuccess: () => {
        setFrom('')
        setTo('')
        setReason('')
      },
    })
  }

  return (
    <Card className="p-6 sm:p-8">
      <FormSection title={labels?.title ?? m.hours.closuresTitle} description={labels?.hint ?? m.hours.closuresHint}>
        {closures.length ? (
          <ul className="divide-y divide-border rounded-xl border border-border">
            {closures.map((c) => {
              const dates = formatDayRange(c.from, c.to, locale)
              return (
                <li key={c.id} className="flex items-center justify-between gap-4 px-4 py-3">
                  <div className="min-w-0">
                    <p className="font-medium text-foreground">{dates}</p>
                    {c.reason && <p className="truncate text-sm text-muted">{c.reason}</p>}
                  </div>
                  <IconButton
                    icon="trash"
                    tone="danger"
                    disabled={pending}
                    label={fmt(m.hours.removeClosure, { dates })}
                    onClick={() => run(() => remove(c.id), { success: m.hours.closureRemoved })}
                  />
                </li>
              )
            })}
          </ul>
        ) : (
          <p className="rounded-xl border border-dashed border-border px-4 py-6 text-center text-sm text-muted">{labels?.empty ?? m.hours.closuresEmpty}</p>
        )}
        <form onSubmit={add} noValidate className="grid gap-4 sm:grid-cols-2">
          <FormField label={m.hours.closureFrom} required>
            {(p) => <Input {...p} type="date" min={today} value={from} onChange={(e) => setFrom(e.target.value)} />}
          </FormField>
          <FormField label={m.hours.closureTo} error={error ? m.hours.closureIssues[error] : undefined}>
            {(p) => <Input {...p} type="date" min={from || today} value={lastDay} onChange={(e) => setTo(e.target.value)} />}
          </FormField>
          <FormField label={m.hours.closureReason} hint={m.hours.closureReasonHint} className="sm:col-span-2">
            {(p) => <Input {...p} maxLength={MAX_REASON_LENGTH} value={reason} onChange={(e) => setReason(e.target.value)} />}
          </FormField>
          <div className="sm:col-span-2">
            <Button type="submit" variant="secondary" disabled={pending || !from}>
              <Icon name="plus" className="h-4 w-4" />
              {m.hours.addClosure}
            </Button>
          </div>
        </form>
      </FormSection>
    </Card>
  )
}
