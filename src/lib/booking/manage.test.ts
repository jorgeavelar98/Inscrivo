import { describe, expect, it } from 'vitest'
import { ownerActions, ownerActionsFor, planOwnerAction, refundBlocksClose, refusalRecovery, statusEmailFor, statusTone } from './manage'
import { ERROR_CODES } from '@/lib/actions'
import { hasPermission, type Role } from '@/lib/rbac'
import type { PaymentSnapshot } from './status'
import { emailDeposit } from './deposit-facts'
import { ALL_CARDS } from '@/lib/payments/owed'
import { bookingSettingsSchema } from './settings'

const noDeposit: PaymentSnapshot = { method: null, depositCents: 0, depositStatus: 'not_required', paidCents: 0 }
const owed: PaymentSnapshot = { method: null, depositCents: 2000, depositStatus: 'awaiting', paidCents: 0 }
const appt = (status: Parameters<typeof ownerActions>[0]['status'], payment: PaymentSnapshot = noDeposit) => ({ status, type: 'appointment' as const, payment })

describe('owner actions', () => {
  it('offers what the status allows', () => {
    expect(ownerActions(appt('pending'))).toEqual(['confirm', 'decline', 'cancel'])
    expect(ownerActions(appt('confirmed'))).toEqual(['complete', 'no_show', 'cancel'])
    expect(ownerActions(appt('canceled'))).toEqual(['reopen'])
    expect(ownerActions(appt('completed'))).toEqual([])
  })

  it('puts "deposit received" first while a deposit is owed', () => {
    expect(ownerActions(appt('pending', owed))[0]).toBe('deposit_received')
    expect(ownerActions(appt('confirmed', owed))[0]).toBe('deposit_received')
    expect(ownerActions(appt('canceled', owed))).not.toContain('deposit_received')
    expect(ownerActions(appt('pending', { ...owed, depositStatus: 'paid', paidCents: 2000 }))).not.toContain('deposit_received')
  })

  it('confirms a pending booking when its deposit arrives, and emails the customer', () => {
    const r = planOwnerAction(appt('pending', owed), 'deposit_received')
    expect(r).toEqual({ ok: true, plan: { to: 'confirmed', payment: { ...owed, depositStatus: 'paid', paidCents: 2000 }, permissions: ['bookings:manage'], email: 'confirmed' } })
    const already = planOwnerAction(appt('confirmed', owed), 'deposit_received')
    expect(already.ok && already.plan.email).toBe(null)
    expect(planOwnerAction(appt('pending'), 'deposit_received').ok).toBe(false)
  })

  it('records a deposit received by hand as not paid by card, even after a card hold ended', () => {
    // A card hold ran out, the owner reopened the booking, and the customer paid in cash
    const leftFromHold: PaymentSnapshot = { ...owed, method: 'card' }
    const r = planOwnerAction(appt('pending', leftFromHold), 'deposit_received')
    expect(r.ok && r.plan.payment).toEqual({ method: null, depositCents: 2000, depositStatus: 'paid', paidCents: 2000 })
    // So the customer's email doesn't say it was paid by card
    expect(emailDeposit({ booking: { status: 'confirmed', payment: r.ok ? r.plan.payment : null, endsAt: null, isEstimate: false }, settings: bookingSettingsSchema.parse({}), cards: ALL_CARDS, payUrl: null }).collection).not.toBe('card')
  })

  it('maps actions to status, permission and email', () => {
    expect(planOwnerAction(appt('pending'), 'confirm')).toEqual({ ok: true, plan: { to: 'confirmed', payment: null, permissions: ['bookings:manage'], email: 'confirmed' } })
    expect(planOwnerAction(appt('pending'), 'decline')).toMatchObject({ plan: { to: 'declined', email: 'declined' } })
    expect(planOwnerAction(appt('confirmed'), 'cancel')).toMatchObject({ plan: { to: 'canceled', permissions: ['bookings:cancel'], email: 'canceled' } })
    expect(planOwnerAction(appt('confirmed'), 'no_show')).toMatchObject({ plan: { to: 'no_show', email: null } })
    expect(planOwnerAction(appt('canceled'), 'reopen')).toMatchObject({ plan: { to: 'pending', permissions: ['bookings:cancel'], email: null } })
    expect(planOwnerAction(appt('completed'), 'cancel').ok).toBe(false)
    expect(planOwnerAction(appt('confirmed'), 'mark_ready').ok).toBe(false)
  })

  it('lets an order be marked ready (emailing the customer), then completed', () => {
    const order = (status: Parameters<typeof ownerActions>[0]['status']) => ({ status, type: 'preorder' as const, payment: noDeposit })
    expect(ownerActions(order('confirmed'))).toEqual(['mark_ready', 'complete', 'cancel'])
    expect(ownerActions(order('ready'))).toEqual(['complete', 'cancel'])
    expect(planOwnerAction(order('confirmed'), 'mark_ready')).toEqual({ ok: true, plan: { to: 'ready', payment: null, permissions: ['bookings:manage'], email: 'ready' } })
    expect(planOwnerAction(order('ready'), 'complete')).toMatchObject({ plan: { to: 'completed', email: null } })
    expect(planOwnerAction(order('confirmed'), 'no_show').ok).toBe(false)
  })

  it('gives each status a badge tone', () => {
    expect(statusTone('pending')).toBe('warning')
    expect(statusTone('confirmed')).toBe('success')
    expect(statusTone('no_show')).toBe('danger')
    expect(statusTone('canceled')).toBe('neutral')
  })

  it('picks the customer email from the status change, whoever made it', () => {
    expect(statusEmailFor('pending', 'confirmed')).toBe('confirmed')
    expect(statusEmailFor('confirmed', 'confirmed')).toBe(null)
    // A hold that gets placed sends the "placed" emails instead
    expect(statusEmailFor('awaiting_payment', 'confirmed')).toBe(null)
    expect(statusEmailFor('confirmed', 'ready')).toBe('ready')
    expect(statusEmailFor('pending', 'declined')).toBe('declined')
    expect(statusEmailFor('awaiting_payment', 'canceled')).toBe('canceled')
    expect(statusEmailFor('canceled', 'pending')).toBe(null)
    expect(statusEmailFor('confirmed', 'completed')).toBe(null)
    expect(statusEmailFor('confirmed', 'no_show')).toBe(null)
  })

  it('asks for refund permission to close a booking that holds card money', () => {
    const paid = { ...appt('confirmed'), cardRefundableCents: 2000 }
    expect(planOwnerAction(paid, 'cancel')).toMatchObject({ plan: { permissions: ['bookings:cancel', 'payments:manage'] } })
    expect(planOwnerAction({ ...appt('pending'), cardRefundableCents: 2000 }, 'decline')).toMatchObject({ plan: { permissions: ['bookings:manage', 'payments:manage'] } })
    // Keeping the deposit on a no-show, or money already refunded, needs no refund decision
    expect(planOwnerAction(paid, 'no_show')).toMatchObject({ plan: { permissions: ['bookings:manage'] } })
    expect(planOwnerAction({ ...paid, cardRefundableCents: 0 }, 'cancel')).toMatchObject({ plan: { permissions: ['bookings:cancel'] } })
  })

  it('offers each member only what they may do, and says when refunds hold them back', () => {
    const can = (role: Role) => (p: Parameters<typeof hasPermission>[1]) => hasPermission(role, p)
    const paid = { ...appt('confirmed'), cardRefundableCents: 2000 }
    expect(ownerActionsFor(paid, can('owner'))).toEqual(['complete', 'no_show', 'cancel'])
    expect(ownerActionsFor(paid, can('member'))).toEqual(['complete', 'no_show'])
    expect(refundBlocksClose(paid, can('member'))).toBe(true)
    expect(refundBlocksClose(paid, can('owner'))).toBe(false)
    // Support can't cancel anyway: refunds aren't what holds them back
    expect(ownerActionsFor(paid, can('support'))).toEqual(['complete', 'no_show'])
    expect(refundBlocksClose(paid, can('support'))).toBe(false)
    expect(ownerActionsFor(appt('confirmed'), can('member'))).toEqual(['complete', 'no_show', 'cancel'])
    expect(refundBlocksClose(appt('confirmed'), can('member'))).toBe(false)
  })

  it('confirms an estimate only with its final price', () => {
    const estimate = { status: 'pending' as const, type: 'preorder' as const, payment: owed, isEstimate: true }
    expect(ownerActions(estimate)).toEqual(['decline', 'cancel'])
    expect(planOwnerAction(estimate, 'confirm').ok).toBe(false)
    expect(planOwnerAction(estimate, 'deposit_received').ok).toBe(false)
    expect(ownerActions({ ...estimate, isEstimate: false })).toEqual(['deposit_received', 'confirm', 'decline', 'cancel'])
  })
})

describe('refusalRecovery', () => {
  it('reads the booking again when it moved on, and the times again when only the time went', () => {
    for (const code of ['changed', 'outside_window', 'not_found'] as const) expect(refusalRecovery(code)).toBe('refresh')
    for (const code of ['slot_taken', 'daily_cap', 'window_full', 'not_available'] as const) expect(refusalRecovery(code)).toBe('reload_times')
  })

  it('changes nothing for any other refusal', () => {
    const known = new Set(['changed', 'outside_window', 'not_found', 'slot_taken', 'daily_cap', 'window_full', 'not_available'])
    for (const code of ERROR_CODES.filter((c) => !known.has(c))) expect(refusalRecovery(code)).toBeNull()
  })
})
