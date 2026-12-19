'use client'

import { useState } from 'react'
import type { BusinessSettingsPanel as PanelData } from '@/lib/businesses/operator-settings'
import { ENTITLEMENT_FLAGS, ENTITLEMENT_LABELS, STAFF_LIMIT_MAX, type EntitlementFlag } from '@/lib/businesses/overrides'
import { Alert } from '@/components/ui/Alert'
import { Badge } from '@/components/ui/Badge'
import { Button } from '@/components/ui/Button'
import { Card } from '@/components/ui/Card'
import { ConfirmDialog } from '@/components/ui/ConfirmDialog'
import { Input } from '@/components/ui/Field'
import { SegmentedControl } from '@/components/ui/SegmentedControl'
import { cx } from '@/components/ui/cx'
import { useOperatorAction } from '../../../_lib/useOperatorAction'

type Choice = 'plan' | 'on' | 'off'
type Panel = Omit<PanelData, 'history'>
const PLAN_NAMES: Record<string, string> = { basic: 'Basic', standard: 'Standard', pro: 'Pro', custom: 'Custom' }

/** A change waiting for the operator to confirm what it strands */
type Pending = { key: string; body: Record<string, unknown>; title: string; description: string; confirmLabel: string; success: string }

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`

/**
 * One business's own switches (src/lib/businesses/operator-settings.ts): each plan feature as the
 * plan's value, or on or off for this business alone, and suspending it. Taking booking or card
 * deposits away, or suspending, first says what it leaves stranded and asks.
 */
export function BusinessSettingsPanel({ data }: { data: Panel }) {
  const { run, pending, running } = useOperatorAction('/api/operator/business', {}, 'PATCH')
  const [confirm, setConfirm] = useState<Pending | null>(null)
  const [staff, setStaff] = useState(data.overrides.staffCount == null ? '' : String(data.overrides.staffCount))
  const staffValid = staff.trim() === '' || (Number.isInteger(Number(staff)) && Number(staff) >= 1 && Number(staff) <= STAFF_LIMIT_MAX)

  const save = (key: string, body: Record<string, unknown>, success: string) => run({ slug: data.slug, ...body }, { success, key, onDone: () => setConfirm(null) })

  const strands = () => {
    const parts = [
      data.activeBookings > 0 && `${plural(data.activeBookings, 'active booking or order', 'active bookings and orders')}: the owner can’t confirm, cancel or refund them until it’s back on`,
      data.openCardSessions > 0 && `${plural(data.openCardSessions, 'open card payment page', 'open card payment pages')}, closed if they can no longer be paid`,
    ].filter(Boolean)
    return parts.length ? `${parts.join('. ')}.` : 'Nothing is waiting on it right now.'
  }

  const choose = (flag: EntitlementFlag, choice: Choice) => {
    const value = choice === 'plan' ? null : choice === 'on'
    const nowOn = data.effective[flag]
    const willBeOn = value ?? data.planDefaults[flag]
    const body = { entitlements: { [flag]: value } }
    const { label } = ENTITLEMENT_LABELS[flag]
    if ((flag === 'booking' || flag === 'deposits') && nowOn && !willBeOn) {
      setConfirm({
        key: flag,
        body,
        title: `Turn off ${label.toLowerCase()} for ${data.name}?`,
        description: `${flag === 'booking' ? 'Customers can no longer book or order, reminders and calendar feeds stop, and the owner can no longer act on bookings.' : 'Customers can no longer pay deposits by card.'} ${strands()}`,
        confirmLabel: 'Turn off',
        success: `${label} off`,
      })
      return
    }
    save(flag, body, 'Saved')
  }

  const suspend = () =>
    setConfirm({
      key: 'status',
      body: { status: 'suspended' },
      title: `Suspend ${data.name}?`,
      description: `Its website and its customers’ booking pages answer as if it didn’t exist, and reminders stop. The owner can still sign in. ${strands()}`,
      confirmLabel: 'Suspend',
      success: 'Suspended',
    })

  const row = 'flex flex-col gap-3 border-b border-border px-4 py-4 last:border-b-0 sm:flex-row sm:items-center sm:justify-between sm:px-6'
  return (
    <>
      <div className="space-y-6">
        {data.locked && <Alert tone="danger" title="Locked for an unpaid subscription">Booking and card deposits are off while it is locked, whatever these switches say. Paying lifts the lock.</Alert>}

        <Card className="overflow-hidden">
          <div className={row}>
            <div className="min-w-0">
              <span className="font-semibold text-primary">Status</span>
              <p className="text-sm text-muted">{data.status === 'suspended' ? 'Suspended: its site and booking pages answer as if it didn’t exist.' : data.status === 'draft' ? 'Draft: not live yet.' : 'Active.'}</p>
            </div>
            {data.status === 'suspended' ? (
              <Button variant="secondary" size="sm" disabled={pending} loading={running === 'status'} onClick={() => save('status', { status: 'active' }, 'Active again')}>Reactivate</Button>
            ) : (
              <Button variant="danger" size="sm" disabled={pending || data.status === 'draft'} loading={running === 'status'} onClick={suspend}>Suspend</Button>
            )}
          </div>
        </Card>

        <Card className="overflow-hidden">
          <div className="border-b border-border px-4 py-4 sm:px-6">
            <h2 className="font-bold text-primary">Features</h2>
            <p className="text-sm text-muted">Plan: <strong>{PLAN_NAMES[data.plan] ?? data.plan}</strong>. “Plan” follows the plan; On and Off are for this business alone.</p>
          </div>
          {ENTITLEMENT_FLAGS.map((flag) => {
            const override = data.overrides[flag]
            const choice: Choice = override === undefined || override === null ? 'plan' : override ? 'on' : 'off'
            const { label, hint } = ENTITLEMENT_LABELS[flag]
            return (
              <div key={flag} className={row} data-testid={`feature-${flag}`}>
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-semibold text-primary">{label}</span>
                    <Badge tone={data.effective[flag] ? 'success' : 'neutral'}>{data.effective[flag] ? 'On' : 'Off'}</Badge>
                  </div>
                  <p className="text-sm text-muted">{hint}</p>
                </div>
                <div aria-busy={running === flag} className={cx('shrink-0', pending && 'pointer-events-none opacity-60')}>
                  <SegmentedControl
                    label={label}
                    value={choice}
                    onChange={(c) => choose(flag, c)}
                    options={[
                      { value: 'plan', label: `Plan (${data.planDefaults[flag] ? 'on' : 'off'})` },
                      { value: 'on', label: 'On' },
                      { value: 'off', label: 'Off' },
                    ]}
                  />
                </div>
              </div>
            )
          })}
          <div className={row}>
            <div className="min-w-0">
              <label htmlFor="staff-limit" className="font-semibold text-primary">{ENTITLEMENT_LABELS.staffCount.label}</label>
              <p className="text-sm text-muted">{ENTITLEMENT_LABELS.staffCount.hint}</p>
            </div>
            <div className="flex gap-2">
              <Input id="staff-limit" inputMode="numeric" placeholder="Plan" value={staff} onChange={(e) => setStaff(e.target.value)} invalid={!staffValid} className="w-24" />
              <Button
                variant="secondary"
                size="sm"
                disabled={pending || !staffValid || (staff.trim() === '' ? data.overrides.staffCount == null : Number(staff) === data.overrides.staffCount)}
                loading={running === 'staff'}
                onClick={() => save('staff', { entitlements: { staffCount: staff.trim() === '' ? null : Number(staff) } }, 'Staff limit saved')}
              >
                Save
              </Button>
            </div>
          </div>
        </Card>
      </div>

      <ConfirmDialog
        open={confirm !== null}
        onClose={() => setConfirm(null)}
        onConfirm={() => confirm && save(confirm.key, confirm.body, confirm.success)}
        title={confirm?.title ?? ''}
        description={confirm?.description ?? ''}
        confirmLabel={confirm?.confirmLabel ?? ''}
        cancelLabel="Keep it"
        destructive
        busy={confirm !== null && running === confirm.key}
      />
    </>
  )
}
