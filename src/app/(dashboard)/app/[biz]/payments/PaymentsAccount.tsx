'use client'

import { useState } from 'react'
import { disconnectStripe, refreshStripeStatus, startStripeOnboarding } from '@/lib/payments/actions'
import type { StripeAccountRow } from '@/lib/payments/accounts'
import { useTranslation } from '@/lib/i18n/provider'
import { fmt } from '@/lib/i18n/locale'
import { Card } from '@/components/ui/Card'
import { Alert } from '@/components/ui/Alert'
import { Badge } from '@/components/ui/Badge'
import { Button, buttonClasses } from '@/components/ui/Button'
import { NavLink } from '@/components/ui/navigation'
import { Icon } from '@/components/ui/Icon'
import { ConfirmDialog } from '@/components/ui/ConfirmDialog'
import type { Tone } from '@/components/ui/tones'
import { useActionRunner } from '@/components/dashboard/useActionRunner'
import { leaveFor } from '@/components/ui/leave'

/** Stripe's own dashboard: a full-dashboard account signs in there with its own login. */
const STRIPE_DASHBOARD_URL = 'https://dashboard.stripe.com'

/** Payments → the business's Stripe account: connect, finish setup, status, disconnect. */
export function PaymentsAccount({ businessId, slug, account, livemode, cardOn, operator, notice }: {
  businessId: string
  slug: string
  account: StripeAccountRow | null
  livemode: boolean
  cardOn: boolean
  operator: boolean
  notice: 'returned' | 'expired' | null
}) {
  const { m } = useTranslation()
  const t = m.payments
  const { run, pending, running } = useActionRunner()
  const [confirming, setConfirming] = useState(false)

  const openStripe = () =>
    run(() => startStripeOnboarding({ businessId }), { key: 'onboard', onSuccess: ({ url }) => leaveFor(url) })

  const connected = account && !account.disconnectedAt
  const onboardButton = (label: string) => (
    <Button variant="primary" onClick={openStripe} loading={running === 'onboard'} disabled={pending || operator}>
      {label}
      <Icon name="external" className="h-4 w-4" />
    </Button>
  )

  return (
    <div className="space-y-6">
      {!livemode && <Badge tone="warning">{t.testMode}</Badge>}
      {notice === 'returned' && connected && <Alert tone="info">{t.returned}</Alert>}
      {notice === 'expired' && connected && !account.chargesEnabled && <Alert tone="warning">{t.linkExpired}</Alert>}
      {operator && !connected && <Alert tone="info">{t.ownerOnly}</Alert>}

      {!account && (
        <Card className="p-6">
          <h2 className="text-lg font-bold text-primary">{t.connectTitle}</h2>
          <p className="mt-1 max-w-prose text-sm text-muted">{t.connectBody}</p>
          <div className="mt-5">{onboardButton(t.connect)}</div>
        </Card>
      )}

      {account?.disconnectedAt && (
        <Card className="p-6">
          <h2 className="text-lg font-bold text-primary">{t.disconnectedTitle}</h2>
          <p className="mt-1 text-sm text-muted">{t.disconnectedBody}</p>
          <div className="mt-5">{onboardButton(t.reconnect)}</div>
        </Card>
      )}

      {connected && !account.chargesEnabled && (
        <Card className="p-6">
          <h2 className="text-lg font-bold text-primary">{t.resumeTitle}</h2>
          <p className="mt-1 text-sm text-muted">{t.resumeBody}</p>
          {/* Stripe names fields (e.g. representative.email), not sentences: show how many are left */}
          {account.requirementsDue.length > 0 && <p className="mt-3 text-sm font-semibold text-primary">{fmt(t.due, { n: account.requirementsDue.length })}</p>}
          {operator && <p className="mt-4 text-sm text-muted">{t.ownerOnly}</p>}
          <div className="mt-5">{onboardButton(t.resume)}</div>
        </Card>
      )}

      {connected && (
        <Card className="overflow-hidden">
          <div className="border-b border-border px-6 py-4">
            <h2 className="font-bold text-primary">{t.statusTitle}</h2>
            {account.chargesEnabled && <p className="text-sm text-muted">{t.ready}</p>}
          </div>
          <dl className="divide-y divide-border">
            <StatusRow label={t.charges} tone={account.chargesEnabled ? 'success' : account.cardPaymentsStatus === 'pending' ? 'info' : 'neutral'}
              value={account.chargesEnabled ? t.statusOn : account.cardPaymentsStatus === 'pending' ? t.statusPending : t.statusOff} />
            <StatusRow label={t.payouts} tone={account.payoutsEnabled ? 'success' : 'neutral'} value={account.payoutsEnabled ? t.statusOn : t.statusOff} />
          </dl>
          {account.chargesEnabled && (
            <div className="border-t border-border px-6 py-4 text-sm">
              {cardOn ? (
                <p className="text-muted">{t.cardOn}</p>
              ) : (
                <p className="text-muted">
                  {t.cardOff}{' '}
                  <NavLink href={`/${slug}/settings/booking`} className="font-semibold text-primary underline">{t.bookingRules}</NavLink>
                </p>
              )}
            </div>
          )}
          <div className="flex flex-wrap gap-2 border-t border-border px-6 py-4">
            <a href={STRIPE_DASHBOARD_URL} target="_blank" rel="noreferrer" className={buttonClasses({ variant: 'secondary', size: 'sm' })}>
              {t.openStripe}
              <Icon name="external" className="h-4 w-4" />
            </a>
            <Button variant="subtle" size="sm" onClick={() => run(() => refreshStripeStatus({ businessId }), { key: 'refresh', success: t.refreshed })}
              loading={running === 'refresh'} disabled={pending}>
              <Icon name="refresh" className="h-4 w-4" />
              {t.refresh}
            </Button>
            <Button variant="subtle" size="sm" className="text-danger hover:text-danger sm:ml-auto" onClick={() => setConfirming(true)} disabled={pending}>
              {t.disconnect}
            </Button>
          </div>
        </Card>
      )}

      <ConfirmDialog
        open={confirming}
        onClose={() => setConfirming(false)}
        onConfirm={() => run(() => disconnectStripe({ businessId }), { key: 'disconnect', success: t.disconnected, onDone: () => setConfirming(false) })}
        title={t.disconnectTitle}
        description={t.disconnectBody}
        confirmLabel={t.disconnect}
        cancelLabel={m.common.cancel}
        destructive
        busy={running === 'disconnect'}
      />
    </div>
  )
}

function StatusRow({ label, value, tone }: { label: string; value: string; tone: Tone }) {
  return (
    <div className="flex items-center justify-between gap-4 px-6 py-3">
      <dt className="text-sm text-primary">{label}</dt>
      <dd><Badge tone={tone}>{value}</Badge></dd>
    </div>
  )
}
