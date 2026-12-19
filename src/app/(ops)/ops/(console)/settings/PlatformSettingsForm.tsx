'use client'

import { useState } from 'react'
import type { PlatformSettings } from '@/lib/platform/settings'
import { Alert } from '@/components/ui/Alert'
import { Button } from '@/components/ui/Button'
import { Card } from '@/components/ui/Card'
import { ConfirmDialog } from '@/components/ui/ConfirmDialog'
import { Input } from '@/components/ui/Field'
import { Textarea } from '@/components/ui/Form'
import { SegmentedControl } from '@/components/ui/SegmentedControl'
import PageHeader from '@/components/ui/PageHeader'
import { useOperatorAction } from '../_lib/useOperatorAction'

/** What a switch left empty follows (env vars, the code's default), so the form can say what is in force */
export interface SettingFallbacks {
  supportEmail: string
  googleSignIn: boolean
  leadAssignees: string[]
  operators: string[]
  twilioConfigured: boolean
}

const ERRORS: Record<string, string> = {
  twilio_missing: 'Twilio isn’t set up in Vercel yet (TWILIO_ACCOUNT_SID, TWILIO_AUTH_TOKEN, TWILIO_FROM). Phone codes stay off until it is.',
}

/** A list typed one per line or separated by commas */
const listOf = (text: string) => [...new Set(text.split(/[\n,]/).map((s) => s.trim()).filter(Boolean))]
const EMAIL = /^[^@\s]+@[^@\s]+\.[^@\s]+$/
const sameList = (a: readonly string[], b: readonly string[]) => a.length === b.length && a.every((x, i) => x === b[i])

/** The platform defaults: each switch saves on its own, and every change is logged with who made it. */
export function PlatformSettingsForm({ settings, fallbacks }: { settings: PlatformSettings; fallbacks: SettingFallbacks }) {
  const { run, pending, running } = useOperatorAction('/api/operator/platform', ERRORS, 'PATCH')
  const [support, setSupport] = useState(settings.supportEmail ?? '')
  const [inbox, setInbox] = useState(settings.contactInbox)
  const [alerts, setAlerts] = useState(settings.alertEmails.join('\n'))
  const [assignees, setAssignees] = useState((settings.leadAssignees ?? fallbacks.leadAssignees).join('\n'))
  const supportValid = support.trim() === '' || EMAIL.test(support.trim())
  const inboxValid = EMAIL.test(inbox.trim())
  const alertList = listOf(alerts.toLowerCase())
  const alertsValid = alertList.length <= 10 && alertList.every((e) => EMAIL.test(e))
  const assigneeList = listOf(assignees)
  const assigneesValid = assigneeList.length <= 20 && assigneeList.every((n) => n.length <= 60)
  const google = settings.googleSignIn === null ? 'follow' : settings.googleSignIn ? 'on' : 'off'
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
            <Button variant="secondary" size="sm" disabled={pending || !daysValid || Number(days) === settings.lockoutDays} aria-label="Save lockout days" loading={running === 'days'} onClick={() => save('days', { lockoutDays: Number(days) })}>Save</Button>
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
      {!settings.billingLivemode && <Alert tone="warning" className="mt-4" title="Billing is in test mode">Live subscriptions don&apos;t change any business. Switch to live only when the live steps in the Phase 8 runbook are done.</Alert>}

      <h2 className="mb-1 mt-8 font-bold text-primary">Email and people</h2>
      <p className="mb-3 text-sm text-muted">Where mail goes and who is named. A field left empty follows its setting in Vercel.</p>
      <Card className="overflow-hidden">
        <div className={row}>
          <div className="min-w-0">
            <label htmlFor="support-email" className="font-semibold text-primary">Support email</label>
            <p className="text-sm text-muted">What owners are told to write to (Plan page, replies to team invites). In use: <strong className="break-all">{support.trim() || fallbacks.supportEmail}</strong></p>
          </div>
          <div className="flex min-w-0 gap-2">
            <Input id="support-email" type="email" placeholder={fallbacks.supportEmail} value={support} onChange={(e) => setSupport(e.target.value)} invalid={!supportValid} className="min-w-0 sm:w-64" />
            <Button variant="secondary" size="sm" disabled={pending || !supportValid || (support.trim() || null) === settings.supportEmail} aria-label="Save support email" loading={running === 'support'} onClick={() => save('support', { supportEmail: support.trim() || null })}>Save</Button>
          </div>
        </div>
        <div className={row}>
          <div className="min-w-0">
            <label htmlFor="contact-inbox" className="font-semibold text-primary">Contact form inbox</label>
            <p className="text-sm text-muted">Where the website’s “Get a website” inquiries go.</p>
          </div>
          <div className="flex min-w-0 gap-2">
            <Input id="contact-inbox" type="email" value={inbox} onChange={(e) => setInbox(e.target.value)} invalid={!inboxValid} className="min-w-0 sm:w-64" />
            <Button variant="secondary" size="sm" disabled={pending || !inboxValid || inbox.trim().toLowerCase() === settings.contactInbox} aria-label="Save contact inbox" loading={running === 'inbox'} onClick={() => save('inbox', { contactInbox: inbox.trim() })}>Save</Button>
          </div>
        </div>
        <div className={row}>
          <div className="min-w-0 sm:max-w-sm">
            <label htmlFor="alert-emails" className="font-semibold text-primary">Alert recipients</label>
            <p className="text-sm text-muted">Who gets billing alerts (new subscription, failed payment). One per line, up to 10. Empty sends them to every operator: {fallbacks.operators.join(', ') || 'none yet'}.</p>
          </div>
          <div className="flex min-w-0 flex-col gap-2 sm:items-end">
            <Textarea id="alert-emails" rows={3} value={alerts} onChange={(e) => setAlerts(e.target.value)} invalid={!alertsValid} className="min-w-0 sm:w-64" />
            <Button variant="secondary" size="sm" disabled={pending || !alertsValid || sameList(alertList, settings.alertEmails)} aria-label="Save alert recipients" loading={running === 'alerts'} onClick={() => save('alerts', { alertEmails: alertList })}>Save</Button>
          </div>
        </div>
        <div className={row}>
          <div className="min-w-0 sm:max-w-sm">
            <label htmlFor="lead-assignees" className="font-semibold text-primary">Lead assignees</label>
            <p className="text-sm text-muted">The names leads can be assigned to, one per line. {settings.leadAssignees === null ? 'Now following OPERATOR_ASSIGNEES in Vercel.' : 'Set here.'}</p>
          </div>
          <div className="flex min-w-0 flex-col gap-2 sm:items-end">
            <Textarea id="lead-assignees" rows={3} value={assignees} onChange={(e) => setAssignees(e.target.value)} invalid={!assigneesValid} className="min-w-0 sm:w-64" />
            <Button variant="secondary" size="sm" disabled={pending || !assigneesValid || (settings.leadAssignees !== null && sameList(assigneeList, settings.leadAssignees))} aria-label="Save lead assignees" loading={running === 'assignees'} onClick={() => save('assignees', { leadAssignees: assigneeList })}>Save</Button>
          </div>
        </div>
      </Card>

      <h2 className="mb-1 mt-8 font-bold text-primary">Sign-in and verification</h2>
      <Card className="overflow-hidden">
        <div className={row}>
          <div className="min-w-0">
            <span className="font-semibold text-primary">“Continue with Google” on the dashboard</span>
            <p className="text-sm text-muted">Shows or hides the button for owners. It never changes Google sign-in in Supabase. Vercel’s value: {fallbacks.googleSignIn ? 'on' : 'off'}.</p>
          </div>
          <div aria-busy={running === 'google'} className={pending ? 'pointer-events-none opacity-60' : undefined}>
            <SegmentedControl
              label="Continue with Google"
              value={google}
              onChange={(v) => save('google', { googleSignIn: v === 'follow' ? null : v === 'on' })}
              options={[
                { value: 'follow', label: 'Vercel' },
                { value: 'on', label: 'On' },
                { value: 'off', label: 'Off' },
              ]}
            />
          </div>
        </div>
        <div className={row}>
          <div className="min-w-0">
            <span className="font-semibold text-primary">Phone verification (SMS codes)</span>
            <p className="text-sm text-muted">
              {settings.phoneVerification ? 'On: customers can get their booking code by text.' : 'Off: customers verify by email.'} Twilio: <strong>{fallbacks.twilioConfigured ? 'configured' : 'not set up'}</strong>.
              {!fallbacks.twilioConfigured && ' It can be turned on once Twilio’s keys are in Vercel.'}
            </p>
          </div>
          <Button
            variant="secondary"
            size="sm"
            disabled={pending || (!settings.phoneVerification && !fallbacks.twilioConfigured)}
            loading={running === 'phone'}
            onClick={() => save('phone', { phoneVerification: !settings.phoneVerification })}
          >
            {settings.phoneVerification ? 'Turn off' : 'Turn on'}
          </Button>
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
    </>
  )
}
