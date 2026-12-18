'use client'

import { openBillingPortal, startSubscriptionCheckout } from '@/lib/billing/actions'
import type { PlanPageData } from '@/lib/billing/plan-page'
import type { LapseReason, SubscriptionDate } from '@/lib/billing/statuses'
import { useTranslation } from '@/lib/i18n/provider'
import { fmt } from '@/lib/i18n/locale'
import { formatMoney } from '@/lib/money'
import { Alert } from '@/components/ui/Alert'
import { Badge } from '@/components/ui/Badge'
import { Button } from '@/components/ui/Button'
import { Card } from '@/components/ui/Card'
import { leaveFor } from '@/components/ui/leave'
import type { Tone } from '@/components/ui/tones'
import { useActionRunner } from '@/components/dashboard/useActionRunner'

const STATUS_TONE: Record<string, Tone> = { active: 'success', trialing: 'info', past_due: 'danger', unpaid: 'danger', paused: 'warning', incomplete: 'warning', incomplete_expired: 'neutral', canceled: 'neutral' }

/** Settings → Plan: the offer, the subscription, and the two things an owner can do (subscribe, manage billing). */
export function PlanView({ businessId, businessName, data, supportEmail, justSubscribed, operator }: { businessId: string; businessName: string; data: PlanPageData; supportEmail: string; justSubscribed: boolean; operator: boolean }) {
  const { m, locale } = useTranslation()
  const t = m.plan
  const { run, pending, running } = useActionRunner()
  const date = (iso: string) => new Intl.DateTimeFormat(locale, { dateStyle: 'medium' }).format(new Date(iso))
  const days = (n: number) => (n === 1 ? t.oneDay : fmt(t.manyDays, { days: String(n) }))
  const { offer, subscription, banner } = data
  const DATE_LINE: Record<NonNullable<SubscriptionDate>['kind'], string> = { renews: t.renews, trial_ends: t.trialEnds, ends: t.endsOn, ended: t.endedOn }
  // Worded by why the countdown runs; a new reason fails to compile until it has its copy
  const lapse: Record<LapseReason, (typeof t.lapse)[LapseReason]> = t.lapse
  const planName = (plan: string | null) => (plan ? (t.plans as Record<string, string>)[plan] ?? plan : '')

  const subscribe = () => run(() => startSubscriptionCheckout({ businessId }), { key: 'subscribe', onSuccess: ({ url }) => leaveFor(url) })
  const manage = () => run(() => openBillingPortal({ businessId }), { key: 'manage', onSuccess: ({ url }) => leaveFor(url) })

  return (
    <div className="space-y-6">
      {banner.kind === 'locked' && <Alert tone="danger" title={t.lockedTitle}>{t.lockedText}</Alert>}
      {banner.kind === 'warning' && <Alert tone="warning" title={lapse[banner.reason].title}>{fmt(lapse[banner.reason].text, { time: days(banner.daysLeft) })}</Alert>}
      {justSubscribed && <Alert tone="success">{t.subscribedNotice}</Alert>}
      {!data.billingAvailable && <Alert tone="warning">{t.unavailable}</Alert>}
      {operator && <Alert tone="info">{m.errors.owner_only}</Alert>}

      <Card className="overflow-hidden">
        <div className="flex flex-col gap-2 border-b border-border px-4 py-4 sm:flex-row sm:items-center sm:justify-between sm:px-6">
          <div className="min-w-0">
            <h2 className="font-bold text-primary">{t.title}</h2>
            <p className="text-sm text-muted">{fmt(t.hint, { business: businessName })}</p>
          </div>
          <Badge tone={data.state === 'subscribed' ? 'success' : 'neutral'} className="self-start">{t.state[data.state]}</Badge>
        </div>

        <div className="space-y-4 px-4 py-5 sm:px-6">
          {offer && (
            <div className="space-y-1">
              <p className="text-sm text-muted">{fmt(t.offerText, { business: businessName })}</p>
              <p className="text-lg font-bold text-primary">{planName(offer.plan)} · {fmt(t.perMonth, { amount: formatMoney(offer.monthlyCents, locale) })}</p>
              {offer.setupCents ? <p className="text-sm text-muted">{fmt(t.setupOnce, { amount: formatMoney(offer.setupCents, locale) })}</p> : null}
            </div>
          )}
          {subscription && (
            // Under an offer it is what came before: set apart, so the price to pay reads on its own
            <div className={offer ? 'space-y-1 border-t border-border pt-4' : 'space-y-1'}>
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-lg font-bold text-primary">{planName(subscription.plan ?? offer?.plan ?? null)}</span>
                <Badge tone={STATUS_TONE[subscription.status] ?? 'neutral'}>{(t.status as Record<string, string>)[subscription.status] ?? subscription.status}</Badge>
              </div>
              {subscription.monthlyCents !== null && <p className="text-sm text-muted">{fmt(t.perMonth, { amount: formatMoney(subscription.monthlyCents, locale) })}</p>}
              {subscription.date && <p className="text-sm text-muted">{fmt(DATE_LINE[subscription.date.kind], { date: date(subscription.date.at) })}</p>}
            </div>
          )}
          {!offer && !subscription && data.state === 'demo' && <p className="text-sm text-muted">{t.demoText}</p>}
          {!offer && !subscription && data.state === 'offered' && <p className="text-sm text-muted">{fmt(t.noOffer, { email: supportEmail })}</p>}
          {data.state === 'comped' && <p className="text-sm text-muted">{t.compedText}</p>}

          <div className="flex flex-col gap-2 sm:flex-row">
            {data.canSubscribe && !operator && (
              <Button className="w-full sm:w-auto" loading={running === 'subscribe'} disabled={pending} onClick={subscribe}>{t.subscribe}</Button>
            )}
            {data.canManage && !operator && (
              <Button className="w-full sm:w-auto" variant={banner.kind === 'ok' || data.canSubscribe ? 'secondary' : 'primary'} loading={running === 'manage'} disabled={pending} onClick={manage}>
                {banner.kind === 'warning' ? lapse[banner.reason].portal : banner.kind === 'locked' ? t.fixPayment : t.manage}
              </Button>
            )}
          </div>
          {data.canManage && <p className="text-xs text-muted">{t.manageHint} {fmt(t.cancelHint, { email: supportEmail })}</p>}
        </div>
      </Card>
    </div>
  )
}
