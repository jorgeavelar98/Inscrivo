'use client'

import type { ReactNode } from 'react'
import { useTranslation } from '@/lib/i18n/provider'
import { fmt } from '@/lib/i18n/locale'
import { formatMoney } from '@/lib/money'
import { METHOD_LABELS, enabledManualMethods, type BookingSettings } from '@/lib/booking/settings'
import type { BookingPlan, DepositChoice } from '@/lib/booking/plan'
import { CHECKOUT_MIN_MINUTES } from '@/lib/payments/hold'
import { refundPolicyText } from '@/lib/payments/refunds'
import type { Selections } from '@/lib/booking/pricing'
import type { OptionGroup } from '@/lib/catalog/schema'
import { cx } from '@/components/ui/cx'
import { Icon } from '@/components/ui/Icon'

/**
 * Pieces shared by the booking (/book) and ordering (/order) flows on tenant sites. Tenant tokens
 * only (bg-site-*, text-brand, …).
 */

/** A selectable card (service, option, provider, menu item). */
export function ChoiceCard({ selected, onClick, children, className }: { selected?: boolean; onClick?: () => void; children: ReactNode; className?: string }) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={selected}
      className={cx(
        'flex w-full items-start gap-4 rounded-xl border bg-site-bg p-4 text-left transition hover:border-brand focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand',
        selected ? 'border-brand ring-2 ring-brand' : 'border-site-border',
        className,
      )}
    >
      {children}
    </button>
  )
}

export function StepTitle({ children, hint }: { children: ReactNode; hint?: ReactNode }) {
  return (
    <div className="mb-5">
      <h2 className="font-heading text-xl font-semibold md:text-2xl">{children}</h2>
      {hint && <p className="mt-1 text-sm text-site-muted">{hint}</p>}
    </div>
  )
}

/** Option groups as radio-like (max 1) or checkbox-like cards, with +$ and +min. */
export function OptionGroupsPicker({ groups, selections, onChange, showErrors, problems }: {
  groups: OptionGroup[]
  selections: Selections
  onChange: (s: Selections) => void
  showErrors: boolean
  /** Group ids with a problem */
  problems: string[]
}) {
  const { m, locale } = useTranslation()
  const b = m.book
  function toggle(groupId: string, optionId: string, single: boolean, max: number | null) {
    const chosen = selections[groupId] ?? []
    let nextChosen: string[]
    if (single) nextChosen = chosen.includes(optionId) ? [] : [optionId]
    else if (chosen.includes(optionId)) nextChosen = chosen.filter((id) => id !== optionId)
    else if (max !== null && chosen.length >= max) return
    else nextChosen = [...chosen, optionId]
    onChange({ ...selections, [groupId]: nextChosen })
  }
  return (
    <div className="space-y-7">
      {groups.map((g) => {
        const single = g.maxSelect === 1
        const min = Math.max(g.minSelect, g.required ? 1 : 0)
        const hint = single ? b.pickOne : g.maxSelect ? fmt(b.pickUpTo, { n: g.maxSelect }) : min > 1 ? fmt(b.pickAtLeast, { n: min }) : null
        const invalid = showErrors && problems.includes(g.id)
        return (
          <fieldset key={g.id}>
            <legend className="flex w-full items-baseline justify-between gap-3">
              <span className="font-semibold">{g.name}</span>
              <span className={cx('text-xs font-semibold uppercase tracking-wider', invalid ? 'text-brand' : 'text-site-muted')}>
                {[min > 0 ? b.required : b.optional, hint].filter(Boolean).join(' · ')}
              </span>
            </legend>
            <div className="mt-3 grid gap-2 sm:grid-cols-2">
              {g.options.map((o) => {
                const on = (selections[g.id] ?? []).includes(o.id)
                return (
                  <ChoiceCard key={o.id} selected={on} onClick={() => toggle(g.id, o.id, single, g.maxSelect)} className="items-center py-3">
                    <span className={cx('flex h-5 w-5 shrink-0 items-center justify-center border-2', single ? 'rounded-full' : 'rounded', on ? 'border-brand bg-brand text-brand-contrast' : 'border-site-border')}>
                      {on && <Icon name="check" className="h-3.5 w-3.5" />}
                    </span>
                    <span className="min-w-0 flex-1">{o.label}</span>
                    <span className="shrink-0 text-right text-sm text-site-muted">
                      {o.priceDeltaCents !== 0 && <span className="block">{o.priceDeltaCents > 0 ? '+' : '−'}{formatMoney(Math.abs(o.priceDeltaCents), locale)}</span>}
                      {o.durationDeltaMin > 0 && <span className="block">{fmt(b.plusTime, { n: o.durationDeltaMin })}</span>}
                    </span>
                  </ChoiceCard>
                )
              })}
            </div>
          </fieldset>
        )
      })}
    </div>
  )
}

/**
 * The deposit: when the business takes cards and has other ways too, the customer picks one.
 * Card: paid next on Stripe while the time is held. Manual: instructions, confirmed by the
 * business. `laterText` replaces "the business will contact you" (orders priced later get their
 * deposit with the final price). `kind` picks appointment or order wording.
 */
export function DepositStep({ deposit, totalCents, settings, businessName, laterText, choice, onChoose, kind = 'appointment', requested = false }: {
  deposit: BookingPlan['deposit']
  totalCents: number
  settings: BookingSettings
  businessName: string
  laterText?: string
  choice: DepositChoice | null
  onChoose: (choice: DepositChoice) => void
  kind?: 'appointment' | 'order'
  /** The business confirms it itself: until then it can be withdrawn (requestWithdraw) */
  requested?: boolean
}) {
  const { m, locale } = useTranslation()
  const b = m.book
  // Order wording where it differs (pickup, ordering), the booking copy otherwise
  const t = kind === 'order' ? { ...b, ...m.order } : b
  const balance = totalCents - deposit.cents
  const holdMinutes = Math.max(settings.holdMinutes, CHECKOUT_MIN_MINUTES)
  const manualNames = enabledManualMethods(settings).map((method) => METHOD_LABELS[method]).join(', ')
  const picked = choice && deposit.options.includes(choice) ? choice : deposit.collection
  // The business's refund rule for card deposits, stated before the customer pays
  const refundTerms = refundPolicyText(settings.depositRefund, settings.cancellationWindowHours, { ...b.refundPolicy, request: fmt(b.refundPolicy.request, { business: businessName }) }, (cents) => formatMoney(cents, locale), {
    request: requested && settings.requestWithdraw === 'anytime',
  })
  return (
    <div>
      <StepTitle>{b.depositTitle}</StepTitle>
      <div className="rounded-xl border border-site-border bg-site-surface p-5">
        <p className="text-lg font-semibold">{fmt(t.depositDue, { amount: formatMoney(deposit.cents, locale) })}</p>
        {deposit.options.length > 1 && (
          <fieldset className="mt-4">
            <legend className="text-sm font-semibold">{b.depositChoose}</legend>
            <div className="mt-3 grid grid-cols-1 gap-3">
              <ChoiceCard selected={picked === 'card'} onClick={() => onChoose('card')}>
                <Icon name="card" className="mt-0.5 h-5 w-5 shrink-0 text-brand" />
                <span className="min-w-0">
                  <span className="block font-semibold">{b.depositCard}</span>
                  <span className="mt-1 block text-sm text-site-muted">{fmt(t.depositCardHint, { minutes: holdMinutes })}</span>
                  <span className="mt-1 block text-sm text-site-muted">{refundTerms}</span>
                </span>
              </ChoiceCard>
              <ChoiceCard selected={picked === 'manual'} onClick={() => onChoose('manual')}>
                <Icon name="dollar" className="mt-0.5 h-5 w-5 shrink-0 text-brand" />
                <span className="min-w-0">
                  <span className="block font-semibold">{fmt(b.depositOther, { methods: manualNames })}</span>
                  <span className="mt-1 block text-sm text-site-muted">{t.depositOtherHint}</span>
                </span>
              </ChoiceCard>
            </div>
          </fieldset>
        )}
        {deposit.collection === 'card' && deposit.options.length === 1 && (
          <>
            <p className="mt-2 text-sm text-site-muted">{fmt(t.depositCardHint, { minutes: holdMinutes })}</p>
            <p className="mt-2 text-sm text-site-muted">{refundTerms}</p>
          </>
        )}
        {deposit.collection === 'manual' && (
          <>
            <p className="mt-4 text-sm text-site-muted">{t.depositManual}</p>
            <ul className="mt-4 space-y-2">
              {deposit.methods.map((method) => (
                <li key={method} className="rounded-xl border border-site-border bg-site-bg px-4 py-3 text-sm">
                  <span className="font-semibold">{METHOD_LABELS[method]}</span>
                  {settings.payments[method].handle && <span className="ml-2 font-mono">{settings.payments[method].handle}</span>}
                  {settings.payments[method].instructions && <span className="mt-1 block text-site-muted">{settings.payments[method].instructions}</span>}
                </li>
              ))}
            </ul>
          </>
        )}
        {deposit.collection === 'later' && <p className="mt-2 text-sm text-site-muted">{laterText ?? fmt(b.depositLater, { business: businessName })}</p>}
        {balance > 0 && <p className="mt-4 text-sm">{fmt(t.depositBalance, { amount: formatMoney(balance, locale) })}</p>}
      </div>
    </div>
  )
}
