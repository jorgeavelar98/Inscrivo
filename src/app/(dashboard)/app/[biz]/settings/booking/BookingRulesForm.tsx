'use client'

import { useState, useTransition } from 'react'
import { useRouter } from 'next/navigation'
import { saveBookingRules } from '@/lib/booking/actions'
import { MANUAL_METHODS, METHOD_LABELS, METHODS_WITH_HANDLE, POLICY_PRESETS, SLOT_INTERVALS, type BookingRules, type ManualMethod, type Policy } from '@/lib/booking/settings'
import { fieldErrorsUnder } from '@/lib/actions'
import { fmt } from '@/lib/i18n/locale'
import { useMessages } from '@/lib/i18n/provider'
import { Alert } from '@/components/ui/Alert'
import { Card } from '@/components/ui/Card'
import { Input } from '@/components/ui/Field'
import { FormField, FormSection, Switch, Textarea } from '@/components/ui/Form'
import { MoneyInput } from '@/components/ui/MoneyInput'
import { SegmentedControl } from '@/components/ui/SegmentedControl'
import { Select } from '@/components/ui/Select'
import { useToast } from '@/components/ui/Toast'
import { SaveBar } from '@/components/dashboard/SaveBar'
import { ListEditor } from '@/components/dashboard/ListEditor'
import { NavLink } from '@/components/ui/navigation'
import { Button } from '@/components/ui/Button'
import { Icon } from '@/components/ui/Icon'
import type { CardSetup } from '@/lib/payments/accounts'

const DEPOSIT_TYPES = ['none', 'fixed', 'percent', 'full'] as const
const REFUND_AMOUNTS = ['full', 'percent', 'fixed'] as const
const LATE_CANCEL = ['block', 'allow'] as const
const REQUEST_WITHDRAW = ['anytime', 'window'] as const
const MAX_REMINDERS = 3

/** Whole numbers from a number input; empty stays null so "no limit" can be expressed. */
const intOrNull = (value: string) => (value.trim() === '' ? null : Math.max(0, Math.round(Number(value))))

/** Settings → Booking rules: when customers can book, confirmation, deposit, ways to pay, policies. */
/** `appointments`: the business takes appointments; without them (a bakery) the slot rules are hidden. */
/** `card`: whether the business's Stripe account can take cards here (src/lib/payments/accounts.ts). */
export function BookingRulesForm({ businessId, slug, initial, businessEmail, appointments, card, canManagePayments }: {
  businessId: string
  slug: string
  initial: BookingRules
  businessEmail: string | null
  appointments: boolean
  card: CardSetup
  canManagePayments: boolean
}) {
  const m = useMessages()
  const r = m.bookingRules
  const toast = useToast()
  const router = useRouter()
  const [v, setV] = useState(initial)
  const [errors, setErrors] = useState<Record<string, string[]>>({})
  const [pending, start] = useTransition()
  const dirty = JSON.stringify(v) !== JSON.stringify(initial)
  const set = (patch: Partial<BookingRules>) => setV((p) => ({ ...p, ...patch }))
  const setMethod = (method: ManualMethod, patch: Partial<BookingRules['payments'][ManualMethod]>) =>
    set({ payments: { ...v.payments, [method]: { ...v.payments[method], ...patch } } })
  const err = (path: string) => errors[path]?.[0]
  const anyMethod = MANUAL_METHODS.some((k) => v.payments[k].enabled) || (card === 'ready' && v.payments.card)
  const refund = v.depositRefund
  const setRefund = (patch: Partial<BookingRules['depositRefund']>) => set({ depositRefund: { ...refund, ...patch } })
  const refundError = err('depositRefund.value')
  const unusedPresets = POLICY_PRESETS.filter((p) => !v.policies.some((x) => x.key === p.key || x.title === p.title))

  function save(e: React.FormEvent) {
    e.preventDefault()
    setErrors({})
    start(async () => {
      const result = await saveBookingRules({ businessId, rules: v })
      if (result.ok) {
        toast(m.common.saved)
        router.refresh()
      } else {
        setErrors(fieldErrorsUnder(result.fieldErrors, 'rules'))
        toast(m.errors[result.error], 'danger')
      }
    })
  }

  const depositError = err('deposit.value')
  return (
    <Card className="p-6 sm:p-8">
      <form onSubmit={save} noValidate>
        {Object.keys(errors).length > 0 && <Alert tone="danger" className="mb-6">{m.errors.invalid}</Alert>}

        {appointments && <FormSection title={r.schedulingTitle} description={r.schedulingHint}>
          <div className="grid gap-4 sm:grid-cols-2">
            <FormField label={r.slotInterval}>
              {() => (
                <Select aria-label={r.slotInterval} value={String(v.slotIntervalMin)}
                  options={SLOT_INTERVALS.map((n) => ({ value: String(n), label: fmt(r.minutes, { n }) }))}
                  onChange={(n) => set({ slotIntervalMin: Number(n) })} />
              )}
            </FormField>
            <FormField label={r.minNotice} hint={r.minNoticeHint} error={err('minNoticeMin') && m.common.checkField}>
              {(p) => <Input {...p} type="number" min={0} step={0.5} inputMode="decimal" value={v.minNoticeMin / 60}
                onChange={(e) => set({ minNoticeMin: Math.max(0, Math.round(Number(e.target.value || 0) * 60)) })} />}
            </FormField>
            <FormField label={r.maxDaysAhead} error={err('maxDaysAhead') && m.common.checkField}>
              {(p) => <Input {...p} type="number" min={1} max={365} value={v.maxDaysAhead} onChange={(e) => set({ maxDaysAhead: intOrNull(e.target.value) ?? 1 })} />}
            </FormField>
            <FormField label={r.dailyCap} hint={r.dailyCapHint} error={err('dailyCap') && m.common.checkField}>
              {(p) => <Input {...p} type="number" min={1} value={v.dailyCap ?? ''} onChange={(e) => set({ dailyCap: intOrNull(e.target.value) || null })} />}
            </FormField>
          </div>
        </FormSection>}

        <FormSection title={r.approvalTitle} description={r.approvalHint}>
          <SegmentedControl label={r.approvalTitle} value={v.approval} onChange={(approval) => set({ approval })}
            options={(['auto', 'manual'] as const).map((a) => ({ value: a, label: r.approval[a] }))} />
        </FormSection>

        <FormSection title={r.changesTitle} description={r.changesHint}>
          <div className="flex flex-col gap-4">
            <FormField label={r.cancellationWindow} error={err('cancellationWindowHours') && m.common.checkField}>
              {(p) => <Input {...p} type="number" min={0} className="sm:w-40" value={v.cancellationWindowHours} onChange={(e) => set({ cancellationWindowHours: intOrNull(e.target.value) ?? 0 })} />}
            </FormField>
            <FormField label={r.lateCancelLabel}>
              {() => (
                <Select aria-label={r.lateCancelLabel} value={v.lateCancel}
                  options={LATE_CANCEL.map((o) => ({ value: o, label: r.lateCancel[o] }))}
                  onChange={(lateCancel) => set({ lateCancel })} />
              )}
            </FormField>
            <FormField label={r.requestWithdrawLabel} hint={r.requestWithdrawHint}>
              {() => (
                <Select aria-label={r.requestWithdrawLabel} value={v.requestWithdraw}
                  options={REQUEST_WITHDRAW.map((o) => ({ value: o, label: r.requestWithdraw[o] }))}
                  onChange={(requestWithdraw) => set({ requestWithdraw })} />
              )}
            </FormField>
            {appointments && <Switch checked={v.allowCustomerReschedule} onCheckedChange={(allowCustomerReschedule) => set({ allowCustomerReschedule })} label={r.allowReschedule} description={r.allowRescheduleHint} />}
          </div>
        </FormSection>

        <FormSection title={r.remindersTitle} description={r.remindersHint}>
          <div className="flex flex-col gap-3">
            {err('reminderHoursBefore') && <Alert tone="danger">{r.duplicateReminder}</Alert>}
            {v.reminderHoursBefore.length === 0 && <p className="text-sm text-muted">{r.noReminders}</p>}
            {v.reminderHoursBefore.map((hours, i) => (
              <div key={i} className="flex items-end gap-2">
                <FormField label={fmt(r.reminderN, { n: i + 1 })} error={err(`reminderHoursBefore.${i}`) && r.reminderRange} className="min-w-0 flex-1 sm:flex-none">
                  {(p) => (
                    <Input {...p} type="number" min={1} max={168} inputMode="numeric" className="sm:w-40" value={hours}
                      onChange={(e) => set({ reminderHoursBefore: v.reminderHoursBefore.map((h, j) => (j === i ? intOrNull(e.target.value) ?? 0 : h)) })} />
                  )}
                </FormField>
                <span className="pb-2.5 text-sm text-muted">{r.hoursBefore}</span>
                <Button variant="ghost" size="sm" aria-label={r.removeReminder} className="mb-1"
                  onClick={() => set({ reminderHoursBefore: v.reminderHoursBefore.filter((_, j) => j !== i) })}>
                  <Icon name="trash" className="h-4 w-4" />
                </Button>
              </div>
            ))}
            {v.reminderHoursBefore.length < MAX_REMINDERS && (
              <Button variant="secondary" size="sm" className="self-start"
                onClick={() => set({ reminderHoursBefore: [...v.reminderHoursBefore, v.reminderHoursBefore.includes(24) ? 2 : 24] })}>
                <Icon name="plus" className="h-4 w-4" />
                {r.addReminder}
              </Button>
            )}
          </div>
        </FormSection>

        <FormSection title={r.depositTitle} description={r.depositHint}>
          <div className="flex flex-col gap-4">
            <Select aria-label={r.depositTitle} value={v.deposit.type}
              options={DEPOSIT_TYPES.map((t) => ({ value: t, label: r.depositType[t] }))}
              onChange={(type) => set({ deposit: { type, value: type === v.deposit.type ? v.deposit.value : type === 'percent' ? 25 : type === 'fixed' ? 2000 : 0 } })} />
            {v.deposit.type === 'fixed' && (
              <FormField label={r.depositAmount} error={depositError && r.depositIssues.depositFixed}>
                {(p) => <MoneyInput {...p} className="sm:w-40" value={v.deposit.value} invalid={Boolean(depositError)} onChange={(cents) => set({ deposit: { type: 'fixed', value: cents ?? 0 } })} />}
              </FormField>
            )}
            {v.deposit.type === 'percent' && (
              <FormField label={r.depositPercent} error={depositError && r.depositIssues.depositPercent}>
                {(p) => <Input {...p} type="number" min={1} max={100} className="sm:w-40" value={v.deposit.value} onChange={(e) => set({ deposit: { type: 'percent', value: intOrNull(e.target.value) ?? 0 } })} />}
              </FormField>
            )}
            {v.deposit.type !== 'none' && !anyMethod && <Alert tone="warning">{r.depositNoMethod}</Alert>}
          </div>
        </FormSection>

        <FormSection title={r.paymentsTitle} description={r.paymentsHint}>
          <div className="flex flex-col gap-4">
            {card === 'ready' && (
              <div className="rounded-xl border border-border p-4">
                <Switch checked={v.payments.card} onCheckedChange={(on) => set({ payments: { ...v.payments, card: on } })} label={r.cardLabel} description={r.cardHint} />
              </div>
            )}
            {card === 'setup' && (
              <p className="text-sm text-muted">
                {r.cardSetup}{' '}
                {canManagePayments && <NavLink href={`/${slug}/payments`} className="font-semibold text-primary underline">{r.cardSetupLink}</NavLink>}
              </p>
            )}
            {MANUAL_METHODS.map((method) => {
              const pm = v.payments[method]
              return (
                <div key={method} className="rounded-xl border border-border p-4">
                  <Switch checked={pm.enabled} onCheckedChange={(enabled) => setMethod(method, { enabled })} label={METHOD_LABELS[method]} />
                  {pm.enabled && (
                    <div className="mt-4 grid gap-4 sm:grid-cols-2">
                      {METHODS_WITH_HANDLE.includes(method) && (
                        <FormField label={r.methodHandle} required error={err(`payments.${method}.handle`) && r.handleRequired}>
                          {(p) => <Input {...p} maxLength={120} placeholder={r.methodHandlePlaceholder[method]} value={pm.handle} onChange={(e) => setMethod(method, { handle: e.target.value })} />}
                        </FormField>
                      )}
                      <FormField label={r.methodInstructions} className={METHODS_WITH_HANDLE.includes(method) ? '' : 'sm:col-span-2'}>
                        {(p) => <Textarea {...p} rows={2} maxLength={500} placeholder={r.methodInstructionsPlaceholder} value={pm.instructions} onChange={(e) => setMethod(method, { instructions: e.target.value })} />}
                      </FormField>
                    </div>
                  )}
                </div>
              )
            })}
          </div>
        </FormSection>

        {v.deposit.type !== 'none' && (card === 'ready' || v.payments.card) && (
          <FormSection title={r.refundTitle} description={fmt(r.refundHint, { hours: v.cancellationWindowHours })}>
            <div className="flex flex-col gap-4">
              <Switch checked={refund.allowed} onCheckedChange={(allowed) => setRefund({ allowed })} label={r.refundAllowed} />
              {refund.allowed && (
                <>
                  <Select aria-label={r.refundAmountLabel} value={refund.amount}
                    options={REFUND_AMOUNTS.map((a) => ({ value: a, label: r.refundAmount[a] }))}
                    onChange={(amount) => setRefund({ amount, value: amount === refund.amount ? refund.value : amount === 'percent' ? 50 : amount === 'fixed' ? 1000 : 0 })} />
                  {refund.amount === 'percent' && (
                    <FormField label={r.depositPercent} error={refundError && r.depositIssues.depositPercent}>
                      {(p) => <Input {...p} type="number" min={1} max={100} className="sm:w-40" value={refund.value} onChange={(e) => setRefund({ value: intOrNull(e.target.value) ?? 0 })} />}
                    </FormField>
                  )}
                  {refund.amount === 'fixed' && (
                    <FormField label={r.depositAmount} error={refundError && r.refundFixedIssue}>
                      {(p) => <MoneyInput {...p} className="sm:w-40" value={refund.value} invalid={Boolean(refundError)} onChange={(cents) => setRefund({ value: cents ?? 0 })} />}
                    </FormField>
                  )}
                </>
              )}
            </div>
          </FormSection>
        )}

        <FormSection title={r.policiesTitle} description={r.policiesHint}>
          <div className="flex flex-col gap-3">
            {err('policies') && <Alert tone="danger">{r.duplicatePolicy}</Alert>}
            <ListEditor<Policy>
              items={v.policies}
              onChange={(update) => setV((p) => ({ ...p, policies: update(p.policies) }))}
              itemLabel={(p, i) => p.title.trim() || fmt(r.policyN, { n: i + 1 })}
              newItem={() => ({ key: `custom-${Date.now().toString(36)}`, title: '', body: '' })}
              addLabel={r.addPolicy}
              max={20}
              empty={r.noPolicies}
              footer={unusedPresets.length > 0 && (
                <Select<string> aria-label={r.addPreset} size="sm" value=""
                  options={[{ value: '', label: r.addPreset }, ...unusedPresets.map((p) => ({ value: p.key, label: p.title }))]}
                  onChange={(key) => {
                    const preset = POLICY_PRESETS.find((p) => p.key === key)
                    if (preset) setV((p) => ({ ...p, policies: [...p.policies, { ...preset }] }))
                  }} />
              )}
              renderItem={(p, update, i) => (
                <div className="flex flex-col gap-3">
                  <FormField label={r.policyTitle} required error={err(`policies.${i}.title`) && m.common.required}>
                    {(fp) => <Input {...fp} maxLength={100} value={p.title} onChange={(e) => update({ title: e.target.value })} />}
                  </FormField>
                  <FormField label={r.policyBody} required error={err(`policies.${i}.body`) && m.common.required}>
                    {(fp) => <Textarea {...fp} rows={2} maxLength={2000} value={p.body} onChange={(e) => update({ body: e.target.value })} />}
                  </FormField>
                </div>
              )}
            />
          </div>
        </FormSection>

        <FormSection title={r.notifyTitle} description={r.notifyHint}>
          <FormField label={r.notifyEmail} hint={r.notifyEmailHint} error={err('notifyOwnerEmail') && m.common.checkField}>
            {(p) => <Input {...p} type="email" placeholder={businessEmail ?? ''} value={v.notifyOwnerEmail ?? ''} onChange={(e) => set({ notifyOwnerEmail: e.target.value.trim() || null })} />}
          </FormField>
        </FormSection>

        <SaveBar pending={pending} disabled={!dirty} onDiscard={dirty ? () => { setV(initial); setErrors({}) } : undefined} />
      </form>
    </Card>
  )
}
