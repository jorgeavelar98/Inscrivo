'use client'

import { useState } from 'react'
import { addClosure, removeClosure } from '@/lib/hours/actions'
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

/** Upcoming whole-business closures: a list with remove, and a form to add one. */
export function ClosuresEditor({ businessId, closures, today }: { businessId: string; closures: Closure[]; today: string }) {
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
    run(() => addClosure({ businessId, closure: { from, to: lastDay, reason } }), {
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
      <FormSection title={m.hours.closuresTitle} description={m.hours.closuresHint}>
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
                  <button
                    type="button"
                    className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-muted transition-colors hover:bg-danger-soft hover:text-danger focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent disabled:opacity-40 pointer-coarse:h-10 pointer-coarse:w-10"
                    disabled={pending}
                    aria-label={fmt(m.hours.removeClosure, { dates })}
                    onClick={() => run(() => removeClosure({ businessId, id: c.id }), { success: m.hours.closureRemoved })}
                  >
                    <Icon name="trash" className="h-4 w-4" />
                  </button>
                </li>
              )
            })}
          </ul>
        ) : (
          <p className="rounded-xl border border-dashed border-border px-4 py-6 text-center text-sm text-muted">{m.hours.closuresEmpty}</p>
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
