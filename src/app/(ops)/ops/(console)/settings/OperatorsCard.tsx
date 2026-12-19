'use client'

import { useState } from 'react'
import type { OperatorList } from '@/lib/platform/operators'
import { formatDate } from '@/lib/format'
import { Badge } from '@/components/ui/Badge'
import { Button } from '@/components/ui/Button'
import { Card } from '@/components/ui/Card'
import { ConfirmDialog } from '@/components/ui/ConfirmDialog'
import { Input } from '@/components/ui/Field'
import { useOperatorAction } from '../_lib/useOperatorAction'

const ERRORS: Record<string, string> = {
  not_root: 'Only a permanent operator can change who has access.',
  invalid_email: 'That isn’t an email address.',
  permanent: 'Permanent operators are set in Vercel (OPERATOR_EMAILS), not here.',
  already_operator: 'They already have access.',
  not_operator: 'They don’t have access anymore.',
}

/**
 * Who can open /ops. Permanent operators come from OPERATOR_EMAILS and always get in; they add and
 * remove the others here (src/lib/platform/operators.ts). Everyone sees the list; only a permanent
 * operator sees the controls, and the route refuses anyone else.
 */
export function OperatorsCard({ operators, root, me }: { operators: OperatorList; root: boolean; me: string }) {
  const { run, pending, running } = useOperatorAction('/api/operator/operators', ERRORS)
  const [email, setEmail] = useState('')
  const [removing, setRemoving] = useState<string | null>(null)
  const valid = /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email.trim())

  const row = 'flex flex-col gap-2 border-b border-border px-4 py-3 last:border-b-0 sm:flex-row sm:items-center sm:justify-between sm:px-6'
  return (
    <section aria-labelledby="operators-heading" className="mt-8">
      <h2 id="operators-heading" className="mb-1 font-bold text-primary">Operators</h2>
      <p className="mb-3 text-sm text-muted">Everyone here can open /ops and any business’s dashboard. Permanent operators are set in Vercel and can’t be removed from here.</p>
      <Card className="overflow-hidden">
        <ul data-testid="operators">
          {operators.permanent.map((o) => (
            <li key={o} className={row}>
              <span className="min-w-0 break-all font-medium text-primary">{o}{o === me && <span className="text-muted"> (you)</span>}</span>
              <Badge tone="neutral" className="self-start sm:self-auto">Permanent</Badge>
            </li>
          ))}
          {operators.added.map((o) => (
            <li key={o.email} className={row}>
              <div className="min-w-0">
                <span className="break-all font-medium text-primary">{o.email}{o.email === me && <span className="text-muted"> (you)</span>}</span>
                <p className="text-xs text-muted">Added {formatDate(o.addedAt)}{o.addedBy ? ` by ${o.addedBy}` : ''}</p>
              </div>
              {root && (
                <Button variant="secondary" size="sm" disabled={pending} loading={running === `remove:${o.email}`} onClick={() => setRemoving(o.email)}>Remove</Button>
              )}
            </li>
          ))}
        </ul>
        {root && (
          <form
            className="flex flex-col gap-2 border-t border-border px-4 py-4 sm:flex-row sm:px-6"
            onSubmit={(e) => {
              e.preventDefault()
              if (valid) run({ action: 'add', email: email.trim() }, { success: 'Operator added', key: 'add', onDone: () => setEmail('') })
            }}
          >
            <label htmlFor="new-operator" className="sr-only">Email of the operator to add</label>
            <Input id="new-operator" type="email" autoComplete="off" placeholder="name@example.com" value={email} onChange={(e) => setEmail(e.target.value)} className="min-w-0 flex-1" />
            <Button type="submit" size="sm" disabled={pending || !valid} loading={running === 'add'}>Add operator</Button>
          </form>
        )}
      </Card>
      <ConfirmDialog
        open={removing !== null}
        onClose={() => setRemoving(null)}
        onConfirm={() => removing && run({ action: 'remove', email: removing }, { success: 'Operator removed', key: `remove:${removing}`, onDone: () => setRemoving(null) })}
        title={`Remove ${removing ?? ''}?`}
        description="They lose access to /ops and to every business’s dashboard on their next page load."
        confirmLabel="Remove"
        cancelLabel="Keep them"
        destructive
        busy={removing !== null && running === `remove:${removing}`}
      />
    </section>
  )
}
