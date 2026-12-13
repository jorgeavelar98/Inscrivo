/**
 * The booking lifecycle as data: which action moves a booking from which statuses to which, who
 * may take it, and for which booking types. Ported and generalized from Preordy's
 * update-order-status. Server actions call `planTransition` before writing; the UI calls
 * `availableActions` to decide which buttons to show.
 *
 *   awaiting_payment ─paid─> pending ─confirm─> confirmed ─complete─> completed
 *          │                    │                   │  └─ready─> ready ─complete─┘ (preorders)
 *        expire              decline             no_show / cancel
 */
import type { Permission } from '@/lib/rbac'

export const BOOKING_STATUSES = [
  'awaiting_payment', 'pending', 'confirmed', 'ready', 'completed', 'declined', 'canceled', 'no_show', 'expired',
] as const
export type BookingStatus = (typeof BOOKING_STATUSES)[number]
export type BookingType = 'appointment' | 'preorder' | 'quote'

/** Statuses that still occupy time or capacity */
export const ACTIVE_STATUSES: BookingStatus[] = ['awaiting_payment', 'pending', 'confirmed', 'ready']
export const UPCOMING_STATUSES: BookingStatus[] = ['pending', 'confirmed', 'ready']

export type Actor = 'owner' | 'customer' | 'system'

export const BOOKING_ACTIONS = [
  'confirm', 'decline', 'mark_ready', 'complete', 'no_show', 'cancel', 'reopen', 'payment_received', 'expire',
] as const
export type BookingAction = (typeof BOOKING_ACTIONS)[number]

interface Rule {
  from: BookingStatus[]
  /** null for a status decided at run time (payment_received: pending or confirmed) */
  to: BookingStatus | null
  actors: Actor[]
  types?: BookingType[]
  permission?: Permission
}

export const TRANSITIONS: Record<BookingAction, Rule> = {
  confirm: { from: ['pending'], to: 'confirmed', actors: ['owner'], permission: 'bookings:manage' },
  decline: { from: ['pending'], to: 'declined', actors: ['owner'], permission: 'bookings:manage' },
  mark_ready: { from: ['confirmed'], to: 'ready', actors: ['owner'], types: ['preorder'], permission: 'bookings:manage' },
  complete: { from: ['confirmed', 'ready'], to: 'completed', actors: ['owner'], permission: 'bookings:manage' },
  no_show: { from: ['confirmed'], to: 'no_show', actors: ['owner'], types: ['appointment'], permission: 'bookings:manage' },
  cancel: { from: ['awaiting_payment', 'pending', 'confirmed', 'ready'], to: 'canceled', actors: ['owner', 'customer'], permission: 'bookings:cancel' },
  reopen: { from: ['canceled', 'declined', 'expired', 'no_show'], to: 'pending', actors: ['owner'], permission: 'bookings:cancel' },
  payment_received: { from: ['awaiting_payment'], to: null, actors: ['system', 'owner'] },
  expire: { from: ['awaiting_payment'], to: 'expired', actors: ['system'] },
}

export type TransitionPlan = { ok: true; to: BookingStatus } | { ok: false; reason: 'not_allowed' | 'wrong_status' | 'wrong_type' }

export function planTransition(
  booking: { status: BookingStatus; type: BookingType },
  action: BookingAction,
  actor: Actor,
  options: { requiresApproval?: boolean } = {},
): TransitionPlan {
  const rule = TRANSITIONS[action]
  if (!rule.actors.includes(actor)) return { ok: false, reason: 'not_allowed' }
  if (rule.types && !rule.types.includes(booking.type)) return { ok: false, reason: 'wrong_type' }
  if (!rule.from.includes(booking.status)) return { ok: false, reason: 'wrong_status' }
  const to = rule.to ?? (options.requiresApproval ? 'pending' : 'confirmed')
  return { ok: true, to }
}

/** Owner actions that apply to this booking now, in display order. */
export function availableActions(booking: { status: BookingStatus; type: BookingType }): BookingAction[] {
  const order: BookingAction[] = ['confirm', 'mark_ready', 'complete', 'decline', 'no_show', 'cancel', 'reopen']
  return order.filter((a) => planTransition(booking, a, 'owner').ok)
}

/** Status after a booking is placed, before any payment. */
export function initialStatus(opts: { holdForPayment: boolean; requiresApproval: boolean }): BookingStatus {
  if (opts.holdForPayment) return 'awaiting_payment'
  return opts.requiresApproval ? 'pending' : 'confirmed'
}

export interface AuditEntry {
  at: string
  actor: Actor
  /** user id or customer id when known */
  actorId?: string | null
  action: BookingAction | 'created' | 'rescheduled' | 'price_adjusted' | 'note'
  from?: BookingStatus
  to?: BookingStatus
  note?: string | null
}

export function auditEntry(entry: Omit<AuditEntry, 'at'>, now = new Date()): AuditEntry {
  return { at: now.toISOString(), ...entry }
}

/** Can the customer still cancel or reschedule, given the business's window? */
export function withinCustomerWindow(startsAt: string | null, windowHours: number, now = new Date()): boolean {
  if (!startsAt) return true
  return new Date(startsAt).getTime() - now.getTime() >= windowHours * 3_600_000
}

export const DEPOSIT_STATUSES = ['not_required', 'awaiting', 'paid', 'refunded'] as const
export type DepositStatus = (typeof DEPOSIT_STATUSES)[number]

export interface PaymentSnapshot {
  method: 'card' | 'zelle' | 'venmo' | 'cashapp' | 'cash' | null
  depositCents: number
  depositStatus: DepositStatus
  paidCents: number
}
