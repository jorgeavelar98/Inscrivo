/**
 * What the business can do with a booking from the dashboard, as pure rules over status.ts:
 * the actions to show, and for each the new status, the payment change, the permission it needs
 * and which email the customer gets. Tested in manage.test.ts; the server action re-runs them on
 * the row it just read, and the database swaps the status only if it is still the one seen.
 */
import type { ErrorCode } from '@/lib/actions'
import type { CustomerAccessRefusal, CustomerCapability } from './customer-access'
import type { Permission } from '@/lib/rbac'
import { refundOnCancel } from '@/lib/payments/refunds'
import type { BookingSettings } from './settings'
import { TRANSITIONS, availableActions, depositReceivedByHand, planTransition, withinCustomerWindow, type BookingAction, type BookingStatus, type BookingType, type PaymentSnapshot } from './status'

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

// ── The customer's own actions ──────────────────────────────────────────────────────────────────
//
// What a customer may do with their booking from its page (/booking/<token>, or /account once
// signed in), by the business's rules (Settings → Booking). Pure and tested like the owner's; the
// server action re-plans on the row it just read and changes it only at the version the page
// showed, so a payment or an owner's change since refuses (`changed`) instead of acting on old
// facts.

// Each is also a customer capability (src/lib/booking/customer-access.ts): what the business lets
// its customers do is decided there, what this booking allows here.
export const CUSTOMER_ACTIONS = ['cancel', 'reschedule'] as const satisfies readonly CustomerCapability[]
export type CustomerAction = (typeof CUSTOMER_ACTIONS)[number]

/**
 * Why the customer can't: the status doesn't allow it (a held booking is let go from the pay
 * page; a ready order is already made), too close to the start (outside the window), the business
 * doesn't let customers move bookings, an order (cancel only), or the time has come — or the
 * business itself doesn't let its customers do it now (`CustomerAccessRefusal`: locked, a plan
 * without it, suspended).
 */
export type CustomerRefusal = 'not_allowed' | 'outside_window' | 'reschedule_off' | 'orders_cancel_only' | 'started' | CustomerAccessRefusal

/**
 * What a customer's page does after the server refused their change (cancel, move), the same on
 * every page that offers one: `refresh` when the booking moved on since the page was read (paid,
 * confirmed, moved by the business, too close now), so the page shows it as it is and the next
 * try carries its new version; `reload_times` when only the time they picked went (someone took
 * it, the day filled, the provider stopped taking bookings). Anything else changes nothing.
 */
export type RefusalRecovery = 'refresh' | 'reload_times'

const RECOVERY: Partial<Record<ErrorCode, RefusalRecovery>> = {
  changed: 'refresh',
  outside_window: 'refresh',
  not_found: 'refresh',
  slot_taken: 'reload_times',
  daily_cap: 'reload_times',
  window_full: 'reload_times',
  not_available: 'reload_times',
}

export function refusalRecovery(code: ErrorCode): RefusalRecovery | null {
  return RECOVERY[code] ?? null
}

/**
 * The business's rules for customers' own changes, plus what the business lets its customers do
 * at all right now (`customerAccess` for each action: its lock, its plan). `customerRules(business)`
 * builds it, so every caller carries both without having to remember either.
 */
export interface CustomerRules extends Pick<BookingSettings, 'cancellationWindowHours' | 'lateCancel' | 'requestWithdraw' | 'allowCustomerReschedule' | 'depositRefund'> {
  access: Record<CustomerAction, CustomerAccessRefusal | null>
}

export interface CustomerRow {
  status: BookingStatus
  type: BookingType
  startsAt: string | null
  payment: Partial<PaymentSnapshot> | null
  /** Its card deposit in this deployment's mode (cardSummary), or null without one */
  card: { paidCents: number; refundedCents: number; refundableCents: number } | null
}

export interface CustomerCancelPlan {
  action: 'cancel'
  to: 'canceled'
  /** The card money going back to the customer (0 when nothing is) */
  refundCents: number
  /** After the window, allowed by the business (lateCancel): nothing refunded automatically */
  late: boolean
  /** A request the business hadn't answered (pending) */
  withdraw: boolean
  /** A deposit the business received by hand (Zelle, cash…): the business's to return */
  keptByHandCents: number
}

export interface CustomerReschedulePlan {
  action: 'reschedule'
}

export type CustomerPlan = CustomerCancelPlan | CustomerReschedulePlan
export type CustomerPlanResult<P extends CustomerPlan = CustomerPlan> = { ok: true; plan: P } | { ok: false; reason: CustomerRefusal }

/** Statuses a customer can change their booking from (a held one is let go on the pay page) */
const CUSTOMER_CHANGEABLE: readonly BookingStatus[] = ['pending', 'confirmed']

function handPaidCents(row: CustomerRow): number {
  const p = row.payment
  if (!p || p.depositStatus !== 'paid' || row.card) return 0
  return Math.max(p.paidCents ?? 0, 0)
}

export function planCustomerAction(row: CustomerRow, action: 'cancel', rules: CustomerRules, now?: Date): CustomerPlanResult<CustomerCancelPlan>
export function planCustomerAction(row: CustomerRow, action: 'reschedule', rules: CustomerRules, now?: Date): CustomerPlanResult<CustomerReschedulePlan>
export function planCustomerAction(row: CustomerRow, action: CustomerAction, rules: CustomerRules, now?: Date): CustomerPlanResult
export function planCustomerAction(row: CustomerRow, action: CustomerAction, rules: CustomerRules, now = new Date()): CustomerPlanResult {
  if (row.type === 'quote' || !CUSTOMER_CHANGEABLE.includes(row.status)) return { ok: false, reason: 'not_allowed' }
  if (!planTransition(row, 'cancel', 'customer').ok) return { ok: false, reason: 'not_allowed' }
  if (row.startsAt && new Date(row.startsAt).getTime() <= now.getTime()) return { ok: false, reason: 'started' }
  const inWindow = withinCustomerWindow(row.startsAt, rules.cancellationWindowHours, now)

  if (action === 'reschedule') {
    if (row.type !== 'appointment') return { ok: false, reason: 'orders_cancel_only' }
    const refused = rules.access.reschedule
    if (refused) return { ok: false, reason: refused }
    if (!rules.allowCustomerReschedule) return { ok: false, reason: 'reschedule_off' }
    if (!inWindow) return { ok: false, reason: 'outside_window' }
    return { ok: true, plan: { action: 'reschedule' } }
  }

  const refused = rules.access.cancel
  if (refused) return { ok: false, reason: refused }
  const keptByHandCents = handPaidCents(row)
  const card = row.card
  // A request nobody answered yet, which the business lets customers withdraw at any time
  if (row.status === 'pending' && rules.requestWithdraw === 'anytime') {
    return { ok: true, plan: { action: 'cancel', to: 'canceled', refundCents: card?.refundableCents ?? 0, late: false, withdraw: true, keptByHandCents } }
  }
  if (!inWindow && rules.lateCancel === 'block') return { ok: false, reason: 'outside_window' }
  const byRule = card
    ? refundOnCancel({ actor: 'customer', startsAt: row.startsAt, windowHours: rules.cancellationWindowHours, rule: rules.depositRefund, paidCents: card.paidCents, refundedCents: card.refundedCents, now })
    : 0
  return {
    ok: true,
    plan: { action: 'cancel', to: 'canceled', refundCents: Math.min(byRule, card?.refundableCents ?? 0), late: !inWindow, withdraw: row.status === 'pending', keptByHandCents },
  }
}

/** Each of the customer's actions, planned: the page shows the ones that are ok, and says why not for the rest. */
export function customerActionsFor(row: CustomerRow, rules: CustomerRules, now = new Date()): Record<CustomerAction, CustomerPlanResult> {
  return {
    cancel: planCustomerAction(row, 'cancel', rules, now),
    reschedule: planCustomerAction(row, 'reschedule', rules, now),
  }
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
