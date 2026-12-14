/**
 * What the business can do with a booking from the dashboard, as pure rules over status.ts:
 * the actions to show, and for each the new status, the payment change, the permission it needs
 * and which email the customer gets. Tested in manage.test.ts; the server action re-runs them on
 * the row it just read, and the database swaps the status only if it is still the one seen.
 */
import type { Permission } from '@/lib/rbac'
import { TRANSITIONS, availableActions, planTransition, type BookingAction, type BookingStatus, type BookingType, type PaymentSnapshot } from './status'

export type OwnerAction = BookingAction | 'deposit_received'
export const OWNER_ACTIONS = ['deposit_received', 'confirm', 'mark_ready', 'complete', 'decline', 'no_show', 'cancel', 'reopen'] as const satisfies readonly OwnerAction[]

export type StatusEmail = 'confirmed' | 'ready' | 'declined' | 'canceled'

export interface ManagedRow {
  status: BookingStatus
  type: BookingType
  payment: Partial<PaymentSnapshot> | null
}

export interface OwnerActionPlan {
  to: BookingStatus
  /** The new payment snapshot, or null to leave it */
  payment: PaymentSnapshot | null
  permission: Permission
  email: StatusEmail | null
}

function depositAwaiting(row: ManagedRow): boolean {
  return (row.payment?.depositCents ?? 0) > 0 && row.payment?.depositStatus === 'awaiting'
}

/** Actions to offer for this booking, in display order. */
export function ownerActions(row: ManagedRow): OwnerAction[] {
  const actions: OwnerAction[] = availableActions(row)
  if (depositAwaiting(row) && (row.status === 'pending' || row.status === 'confirmed')) actions.unshift('deposit_received')
  return actions
}

const EMAILS: Partial<Record<OwnerAction, StatusEmail>> = { confirm: 'confirmed', mark_ready: 'ready', decline: 'declined', cancel: 'canceled' }

export function planOwnerAction(row: ManagedRow, action: OwnerAction): { ok: true; plan: OwnerActionPlan } | { ok: false } {
  if (action === 'deposit_received') {
    if (!depositAwaiting(row) || (row.status !== 'pending' && row.status !== 'confirmed')) return { ok: false }
    const payment = row.payment as PaymentSnapshot
    // A booking waiting only on its deposit is confirmed when the deposit arrives
    const to: BookingStatus = 'confirmed'
    return {
      ok: true,
      plan: {
        to,
        payment: { ...payment, depositStatus: 'paid', paidCents: Math.max(payment.paidCents ?? 0, payment.depositCents) },
        permission: 'bookings:manage',
        email: row.status === 'pending' ? 'confirmed' : null,
      },
    }
  }
  const planned = planTransition(row, action, 'owner')
  if (!planned.ok) return { ok: false }
  return { ok: true, plan: { to: planned.to, payment: null, permission: TRANSITIONS[action].permission ?? 'bookings:manage', email: EMAILS[action] ?? null } }
}

/** Badge tone per status in the dashboard. */
export function statusTone(status: BookingStatus): 'warning' | 'success' | 'info' | 'neutral' | 'danger' {
  switch (status) {
    case 'pending':
    case 'awaiting_payment':
      return 'warning'
    case 'confirmed':
    case 'ready':
      return 'success'
    case 'completed':
      return 'info'
    case 'no_show':
    case 'declined':
      return 'danger'
    default:
      return 'neutral'
  }
}
