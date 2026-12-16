/**
 * What the business can do with a booking from the dashboard, as pure rules over status.ts:
 * the actions to show, and for each the new status, the payment change, the permission it needs
 * and which email the customer gets. Tested in manage.test.ts; the server action re-runs them on
 * the row it just read, and the database swaps the status only if it is still the one seen.
 */
import type { Permission } from '@/lib/rbac'
import { TRANSITIONS, availableActions, depositReceivedByHand, planTransition, type BookingAction, type BookingStatus, type BookingType, type PaymentSnapshot } from './status'

export const OWNER_ACTIONS = ['deposit_received', 'confirm', 'mark_ready', 'complete', 'decline', 'no_show', 'cancel', 'reopen'] as const satisfies readonly (BookingAction | 'deposit_received')[]
export type OwnerAction = (typeof OWNER_ACTIONS)[number]

function isOwnerAction(action: BookingAction): action is Exclude<OwnerAction, 'deposit_received'> {
  return (OWNER_ACTIONS as readonly string[]).includes(action)
}

export type StatusEmail = 'confirmed' | 'ready' | 'declined' | 'canceled'

export interface ManagedRow {
  status: BookingStatus
  type: BookingType
  payment: Partial<PaymentSnapshot> | null
  /** Card money the booking still holds (its card summary's refundable amount, this mode only) */
  cardRefundableCents?: number
  /** An order whose price isn't final yet: confirmed only with its final price (adjustOrderPrice) */
  isEstimate?: boolean
}

export interface OwnerActionPlan {
  to: BookingStatus
  /** The new payment snapshot, or null to leave it */
  payment: PaymentSnapshot | null
  /** Every permission the member needs: the action's own, plus refunds when it closes a booking holding card money */
  permissions: Permission[]
  email: StatusEmail | null
}

/** The rules' view of a dashboard booking (getBooking's row): the same on the server and in the detail views */
export function managedRow(b: { status: BookingStatus; type: BookingType; payment: Partial<PaymentSnapshot> | null; isEstimate: boolean; card: { refundableCents: number } | null }): ManagedRow {
  return { status: b.status, type: b.type, payment: b.payment, isEstimate: b.isEstimate, cardRefundableCents: b.card?.refundableCents ?? 0 }
}

/** Actions that close a booking, and so decide what happens to its card money (the refund dialog) */
export const CLOSES_WITH_REFUND: readonly OwnerAction[] = ['decline', 'cancel']

/**
 * The customer's email for a status change, whoever made it (the business, or a payment that
 * confirmed the booking). A held booking that gets placed sends the "placed" emails instead.
 */
export function statusEmailFor(from: BookingStatus, to: BookingStatus): StatusEmail | null {
  if (from === to) return null
  if (to === 'confirmed') return from === 'pending' ? 'confirmed' : null
  if (to === 'ready' || to === 'declined' || to === 'canceled') return to
  return null
}

function depositAwaiting(row: ManagedRow): boolean {
  return (row.payment?.depositCents ?? 0) > 0 && row.payment?.depositStatus === 'awaiting'
}

/** Actions the status allows for this booking, in display order (before permissions: see ownerActionsFor). */
export function ownerActions(row: ManagedRow): OwnerAction[] {
  const actions: OwnerAction[] = availableActions(row).filter(isOwnerAction)
  if (depositAwaiting(row) && (row.status === 'pending' || row.status === 'confirmed')) actions.unshift('deposit_received')
  return actions.filter((a) => planOwnerAction(row, a).ok)
}

function permissionsFor(row: ManagedRow, action: OwnerAction, base: Permission): Permission[] {
  // Closing a booking decides what happens to its card money, which only someone who can refund may
  return CLOSES_WITH_REFUND.includes(action) && (row.cardRefundableCents ?? 0) > 0 ? [base, 'payments:manage'] : [base]
}

export function planOwnerAction(row: ManagedRow, action: OwnerAction): { ok: true; plan: OwnerActionPlan } | { ok: false } {
  // An estimate is confirmed with its final price (adjustOrderPrice), never as it stands
  if (row.isEstimate && row.type === 'preorder' && (action === 'confirm' || action === 'deposit_received')) return { ok: false }
  if (action === 'deposit_received') {
    if (!depositAwaiting(row) || (row.status !== 'pending' && row.status !== 'confirmed')) return { ok: false }
    const payment = row.payment as PaymentSnapshot
    // A booking waiting only on its deposit is confirmed when the deposit arrives
    const to: BookingStatus = 'confirmed'
    return {
      ok: true,
      plan: {
        to,
        payment: depositReceivedByHand(payment),
        permissions: ['bookings:manage'],
        email: statusEmailFor(row.status, to),
      },
    }
  }
  const planned = planTransition(row, action, 'owner')
  if (!planned.ok) return { ok: false }
  return {
    ok: true,
    plan: { to: planned.to, payment: null, permissions: permissionsFor(row, action, TRANSITIONS[action].permission ?? 'bookings:manage'), email: statusEmailFor(row.status, planned.to) },
  }
}

/** The actions this member may take on the booking: those whose every permission they hold. */
export function ownerActionsFor(row: ManagedRow, can: (p: Permission) => boolean): OwnerAction[] {
  return ownerActions(row).filter((a) => {
    const planned = planOwnerAction(row, a)
    return planned.ok && planned.plan.permissions.every(can)
  })
}

/** Whether declining or canceling is held back only because the member can't refund the card money it holds. */
export function refundBlocksClose(row: ManagedRow, can: (p: Permission) => boolean): boolean {
  const allowed = ownerActionsFor(row, can)
  return ownerActions(row).some((a) => {
    if (!CLOSES_WITH_REFUND.includes(a) || allowed.includes(a)) return false
    const planned = planOwnerAction(row, a)
    return planned.ok && planned.plan.permissions.filter((p) => p !== 'payments:manage').every(can)
  })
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
