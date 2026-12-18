'use client'

import { useState } from 'react'
import type { PlatformSettings } from '@/lib/platform/settings'
import { Alert } from '@/components/ui/Alert'
import { Button } from '@/components/ui/Button'
import { Card } from '@/components/ui/Card'
import { ConfirmDialog } from '@/components/ui/ConfirmDialog'
import { Input } from '@/components/ui/Field'
import PageHeader from '@/components/ui/PageHeader'
import { useOperatorAction } from '../_lib/useOperatorAction'

/** The platform defaults: each switch saves on its own, and every change is logged with who made it. */
export function PlatformSettingsForm({ settings }: { settings: PlatformSettings }) {
  const { run, pending, running } = useOperatorAction('/api/operator/platform', {}, 'PATCH')
  const [confirmMode, setConfirmMode] = useState(false)
  const [days, setDays] = useState(String(settings.lockoutDays))
  const daysValid = Number.isInteger(Number(days)) && days.trim() !== '' && Number(days) >= 0 && Number(days) <= 365

  const save = (key: string, patch: Record<string, unknown>) => run(patch, { success: 'Saved', key, onDone: () => setConfirmMode(false) })

  const row = 'flex flex-col gap-3 border-b border-border px-4 py-4 last:border-b-0 sm:flex-row sm:items-center sm:justify-between sm:px-6'
  return (
    <>
      <PageHeader title="Platform settings" description="Defaults for every business. A business's own value, set on its billing page, wins." />
      <Card className="overflow-hidden">
        <div className={row}>
          <div className="min-w-0">
            <label htmlFor="lockout" className="font-semibold text-primary">Lockout days</label>
            <p className="text-sm text-muted">Days between a failed subscription payment and the lock.</p>
          </div>
          <div className="flex gap-2">
            <Input id="lockout" inputMode="numeric" value={days} onChange={(e) => setDays(e.target.value)} invalid={!daysValid} className="w-24" />
            <Button variant="secondary" size="sm" disabled={pending || !daysValid || Number(days) === settings.lockoutDays} loading={running === 'days'} onClick={() => save('days', { lockoutDays: Number(days) })}>Save</Button>
          </div>
        </div>
        <div className={row}>
          <div className="min-w-0">
            <span className="font-semibold text-primary">A lock takes the site down</span>
            <p className="text-sm text-muted">{settings.lockTakesSiteDown ? 'A locked business’s public site answers like a suspended one.' : 'A locked business’s public site stays up (it only stops taking bookings, orders and card deposits).'}</p>
          </div>
          <Button variant="secondary" size="sm" disabled={pending} loading={running === 'site'} onClick={() => save('site', { lockTakesSiteDown: !settings.lockTakesSiteDown })}>{settings.lockTakesSiteDown ? 'Turn off' : 'Turn on'}</Button>
        </div>
        <div className={row}>
          <div className="min-w-0">
            <span className="font-semibold text-primary">Stripe Tax on subscriptions</span>
            <p className="text-sm text-muted">{settings.stripeTax ? 'On: Checkout collects the business’s address and adds tax.' : 'Off: subscriptions are charged without tax.'} Turn it on only once Stripe Tax is set up on the account.</p>
          </div>
          <Button variant="secondary" size="sm" disabled={pending} loading={running === 'tax'} onClick={() => save('tax', { stripeTax: !settings.stripeTax })}>{settings.stripeTax ? 'Turn off' : 'Turn on'}</Button>
        </div>
        <div className={row}>
          <div className="min-w-0">
            <span className="font-semibold text-primary">Billing mode</span>
            <p className="text-sm text-muted">Only subscriptions in this Stripe mode change a business. Now: <strong>{settings.billingLivemode ? 'live' : 'test'}</strong>.</p>
          </div>
          <Button variant="secondary" size="sm" disabled={pending} loading={running === 'mode'} onClick={() => setConfirmMode(true)}>Switch to {settings.billingLivemode ? 'test' : 'live'}</Button>
        </div>
      </Card>
      <ConfirmDialog
        open={confirmMode}
        onClose={() => setConfirmMode(false)}
        onConfirm={() => save('mode', { billingLivemode: !settings.billingLivemode })}
        title={`Switch billing to ${settings.billingLivemode ? 'test' : 'live'} mode?`}
        description={`Every business is recomputed from its ${settings.billingLivemode ? 'test' : 'live'} subscriptions: its state, its overdue clock and its lock. One with none in ${settings.billingLivemode ? 'test' : 'live'} mode goes back to its offer (or demo), with nothing overdue.${settings.billingLivemode ? '' : ' Do this only after the live steps in the Phase 8 runbook.'}`}
        confirmLabel={`Switch to ${settings.billingLivemode ? 'test' : 'live'}`}
        cancelLabel="Keep it"
        destructive={!settings.billingLivemode}
        busy={running === 'mode'}
      />
      {!settings.billingLivemode && <Alert tone="warning" className="mt-4" title="Billing is in test mode">Live subscriptions don&apos;t change any business. Switch to live only when the live steps in the Phase 8 runbook are done.</Alert>}
    </>
  )
}
