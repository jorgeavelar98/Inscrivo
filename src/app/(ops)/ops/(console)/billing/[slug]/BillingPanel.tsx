'use client'

import { useState } from 'react'
import type { BillingPanelData } from '@/lib/billing/operator-data'
import { billingBadges } from '@/lib/clients'
import { PLANS, type Plan } from '@/lib/entitlements'
import { formatCurrency, formatDate } from '@/lib/format'
import { Alert } from '@/components/ui/Alert'
import { Badge } from '@/components/ui/Badge'
import { Button } from '@/components/ui/Button'
import { Card } from '@/components/ui/Card'
import { ConfirmDialog } from '@/components/ui/ConfirmDialog'
import { Input } from '@/components/ui/Field'
import { MoneyInput } from '@/components/ui/MoneyInput'
import PageHeader from '@/components/ui/PageHeader'
import { Select } from '@/components/ui/Select'
import { NavLink } from '@/components/ui/navigation'
import { useOperatorAction } from '../../_lib/useOperatorAction'

const PLAN_LABELS: Record<Plan, string> = { basic: 'Basic', standard: 'Standard', pro: 'Pro', custom: 'Custom' }
const PLAN_OPTIONS = PLANS.map((p) => ({ value: p, label: PLAN_LABELS[p] }))
const SITE_DOWN_OPTIONS = [
  { value: 'default', label: 'Platform default' },
  { value: 'yes', label: 'Yes, takes the site down' },
  { value: 'no', label: 'No, the site stays up' },
] as const
const ERRORS: Record<string, string> = {
  has_subscription: 'This business has a subscription that is paying. Cancel it first.',
  no_subscription: 'There is no subscription to cancel.',
  no_offer: 'Make an offer first.',
  already_demo: 'It is already in demo.',
  stripe_failed: 'Stripe refused. Nothing changed.',
  billing_unavailable: "Stripe isn't available in this mode here.",
}

/** The operator's billing page for one business. Every button is one action of src/lib/billing/operator.ts. */
export function BillingPanel({ data, links }: { data: BillingPanelData; links: Record<string, string> }) {
  const { run, pending, running } = useOperatorAction('/api/operator/billing', ERRORS)
  const [plan, setPlan] = useState<Plan>(data.offer?.plan ?? 'custom')
  const [monthly, setMonthly] = useState<number | null>(data.offer?.monthlyCents ?? null)
  const [setup, setSetup] = useState<number | null>(data.offer?.setupCents ?? null)
  const [compPlan, setCompPlan] = useState<Plan>('standard')
  const [days, setDays] = useState(data.lockoutDays === null ? '' : String(data.lockoutDays))
  const [fee, setFee] = useState(String(data.depositFeeBps / 100))
  const [confirm, setConfirm] = useState<null | 'period_end' | 'now'>(null)
  const current = data.subscriptions[0] ?? null
  const can = (move: keyof typeof data.moves) => data.moves[move].allowed
  const custom = plan === 'custom'

  const act = (key: string, body: Record<string, unknown>, success: string) =>
    run({ slug: data.slug, ...body }, { success, key, onDone: () => setConfirm(null) })

  const bps = Math.round(Number(fee) * 100)
  const feeValid = fee.trim() !== '' && Number.isFinite(bps) && bps >= 0 && bps <= 2500
  const daysValid = days.trim() === '' || (Number.isInteger(Number(days)) && Number(days) >= 0 && Number(days) <= 365)
  const offerValid = custom ? monthly !== null && monthly >= 100 : true

  return (
    <>
      <PageHeader title={data.name} description={`Billing for ${data.slug}`} />
      <p className="-mt-4 mb-6 text-sm">
        <NavLink href="/ops" className="font-semibold text-accent-dark hover:text-primary">← Clients</NavLink>
      </p>

      <div className="space-y-6">
        {data.banner === 'locked' && <Alert tone="danger" title="Locked">The business is locked since {formatDate(data.lockedAt)}. Booking, ordering, card deposits and reminders are off until it pays.</Alert>}
        {data.banner === 'warning' && <Alert tone="warning" title="Payment overdue">Overdue since {formatDate(data.lapseAt)}. It locks after {data.lockoutDaysInForce} days.</Alert>}
        {data.extraIds.length > 0 && <Alert tone="warning" title="More than one subscription">Only the first one counts. Cancel or refund the others in Stripe: {data.extraIds.map((id) => <a key={id} href={links[id]} target="_blank" rel="noreferrer" className="underline">{id}</a>).reduce<React.ReactNode[]>((a, x, i) => (i ? [...a, ', ', x] : [x]), [])}.</Alert>}

        <Card className="space-y-3 p-4 sm:p-6">
          <div className="flex flex-wrap items-center gap-2">
            <h2 className="font-bold text-primary">State</h2>
            {billingBadges({ billing_state: data.state, locked_at: data.lockedAt, billing_lapse_at: data.lapseAt }).map((b) => (
              <Badge key={b.label} tone={b.tone}>{b.label}</Badge>
            ))}
            <span className="text-sm text-muted">Plan: {PLAN_LABELS[data.plan as Plan] ?? data.plan}</span>
            <Badge tone={data.livemode ? 'success' : 'warning'}>{data.livemode ? 'Stripe live mode' : 'Stripe test mode'}</Badge>
          </div>
          <div className="flex flex-wrap gap-2">
            <Select aria-label="Plan to comp" options={PLAN_OPTIONS} value={compPlan} onChange={setCompPlan} />
            <Button variant="secondary" size="sm" disabled={pending || !can('comp')} loading={running === 'comp'} onClick={() => act('comp', { action: 'comp', plan: compPlan }, 'Marked comped')}>Mark comped</Button>
            <Button variant="secondary" size="sm" disabled={pending || !can('demo')} loading={running === 'demo'} onClick={() => act('demo', { action: 'demo' }, 'Back to demo')}>Back to demo</Button>
          </div>
          <p className="text-xs text-muted">Comped gives the business a plan&apos;s features and nothing to pay. Demo has no end date. Both remove the offer and any countdown or lock; neither is possible while a subscription pays.</p>
        </Card>

        <Card className="space-y-4 p-4 sm:p-6">
          <h2 className="font-bold text-primary">Offer</h2>
          <p className="text-sm text-muted">What the owner can subscribe to from Settings → Plan. {can('offer') ? '' : 'A paying subscription isn’t changed from here: cancel it, then offer again.'}</p>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            <label className="min-w-0 space-y-1 text-sm font-medium text-primary">
              Plan
              <Select aria-label="Plan" options={PLAN_OPTIONS} value={plan} onChange={setPlan} className="block" />
            </label>
            {custom ? (
              <>
                <label className="min-w-0 space-y-1 text-sm font-medium text-primary">
                  Monthly
                  <MoneyInput value={monthly} onChange={setMonthly} aria-label="Monthly amount" className="flex" />
                </label>
                <label className="min-w-0 space-y-1 text-sm font-medium text-primary">
                  Setup fee (blank: none)
                  <MoneyInput value={setup} onChange={setSetup} aria-label="Setup fee" className="flex" />
                </label>
              </>
            ) : (
              <p className="self-end text-sm text-muted sm:col-span-2">A fixed plan&apos;s prices are Stripe&apos;s (found by lookup key).</p>
            )}
          </div>
          <div className="flex flex-wrap gap-2">
            <Button size="sm" disabled={pending || !can('offer') || !offerValid} loading={running === 'offer'} onClick={() => act('offer', { action: 'set_offer', offer: custom ? { plan, monthlyCents: monthly, setupCents: setup || null } : { plan } }, 'Offer saved')}>
              {data.offer ? 'Update offer' : 'Make offer'}
            </Button>
            <Button variant="secondary" size="sm" disabled={pending || !can('send_link')} loading={running === 'link'} onClick={() => act('link', { action: 'send_link' }, 'Link emailed to the owner')}>Email owner the link</Button>
            <Button variant="subtle" size="sm" disabled={pending || !can('remove_offer')} loading={running === 'remove'} onClick={() => act('remove', { action: 'remove_offer' }, 'Offer removed')}>Remove offer</Button>
          </div>
          {data.offer && <p className="text-xs text-muted">Current offer: {PLAN_LABELS[data.offer.plan]}{data.offer.monthlyCents ? ` · ${formatCurrency(data.offer.monthlyCents)}/mo` : ''}{data.offer.setupCents ? ` · ${formatCurrency(data.offer.setupCents)} setup` : ''} (version {data.offer.version})</p>}
        </Card>

        <Card className="space-y-3 p-4 sm:p-6">
          <h2 className="font-bold text-primary">Subscription</h2>
          {!current && <p className="text-sm text-muted">None in {data.livemode ? 'live' : 'test'} mode.</p>}
          {data.subscriptions.map((s) => (
            <div key={s.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm">
              <Badge tone={s.status === 'active' || s.status === 'trialing' ? 'success' : s.status === 'canceled' ? 'neutral' : 'danger'}>{s.status}</Badge>
              <span>{PLAN_LABELS[s.plan ?? 'custom']}{s.monthlyCents !== null ? ` · ${formatCurrency(s.monthlyCents)}/mo` : ''}</span>
              {s.currentPeriodEnd && s.status !== 'canceled' && <span className="text-muted">{s.cancelAt ? 'ends' : 'renews'} {formatDate(s.cancelAt ?? s.currentPeriodEnd)}</span>}
              <a href={links[s.id]} target="_blank" rel="noreferrer" className="min-w-0 truncate font-mono text-xs text-accent-dark hover:text-primary">{s.id}</a>
            </div>
          ))}
          {can('cancel') && (
            <div className="flex flex-wrap gap-2 pt-1">
              <Button variant="secondary" size="sm" disabled={pending || current?.cancelAt !== null} onClick={() => setConfirm('period_end')}>Cancel at period end</Button>
              <Button variant="danger" size="sm" disabled={pending} onClick={() => setConfirm('now')}>Cancel now</Button>
            </div>
          )}
        </Card>

        <Card className="space-y-4 p-4 sm:p-6">
          <h2 className="font-bold text-primary">Limits and fee</h2>
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
            <div className="min-w-0 space-y-1">
              <label htmlFor="lockout" className="text-sm font-medium text-primary">Lockout days</label>
              <Input id="lockout" inputMode="numeric" placeholder={`Default: ${data.platform.lockoutDays}`} value={days} onChange={(e) => setDays(e.target.value)} invalid={!daysValid} className="w-full" />
              <p className="text-xs text-muted">Days between a failed payment and the lock. Blank uses the platform default.</p>
              <Button variant="secondary" size="sm" disabled={pending || !daysValid} loading={running === 'days'} onClick={() => act('days', { action: 'set_lockout_days', days: days.trim() === '' ? null : Number(days) }, 'Lockout days saved')}>Save days</Button>
            </div>
            <div className="min-w-0 space-y-1">
              <label htmlFor="fee" className="text-sm font-medium text-primary">Card deposit fee (%)</label>
              <Input id="fee" inputMode="decimal" value={fee} onChange={(e) => setFee(e.target.value)} invalid={!feeValid} className="w-full" />
              <p className="text-xs text-muted">Taken by {`the platform`} from each card deposit, 0 to 25. Applies to deposits started from now on; refunds give it back.</p>
              <Button variant="secondary" size="sm" disabled={pending || !feeValid} loading={running === 'fee'} onClick={() => act('fee', { action: 'set_deposit_fee', bps }, 'Fee saved')}>Save fee</Button>
            </div>
            <div className="min-w-0 space-y-1">
              <span className="text-sm font-medium text-primary">Lock takes the site down</span>
              <Select
                aria-label="Lock takes the site down"
                options={SITE_DOWN_OPTIONS}
                value={data.lockTakesSiteDown === null ? 'default' : data.lockTakesSiteDown ? 'yes' : 'no'}
                onChange={(v) => act('site', { action: 'set_lock_takes_site_down', value: v === 'default' ? null : v === 'yes' }, 'Saved')}
                className="block"
              />
              <p className="text-xs text-muted">Platform default: {data.platform.lockTakesSiteDown ? 'takes it down' : 'site stays up'}.</p>
            </div>
          </div>
        </Card>
      </div>

      <ConfirmDialog
        open={confirm !== null}
        onClose={() => setConfirm(null)}
        onConfirm={() => confirm && act('cancel', { action: 'cancel', when: confirm }, confirm === 'now' ? 'Subscription canceled' : 'Set to end at the period end')}
        title={confirm === 'now' ? 'Cancel the subscription now?' : 'Cancel at the end of the period?'}
        description={confirm === 'now' ? `${data.name} stops being charged today and starts the lockout countdown (${data.lockoutDaysInForce} days).` : `${data.name} keeps its plan until ${formatDate(current?.currentPeriodEnd ?? null)}, then starts the lockout countdown.`}
        confirmLabel={confirm === 'now' ? 'Cancel now' : 'Cancel at period end'}
        cancelLabel="Keep it"
        destructive
        busy={running === 'cancel'}
      />
    </>
  )
}
