import { describe, expect, it } from 'vitest'
import { ownerActions, planOwnerAction, statusTone } from './manage'
import type { PaymentSnapshot } from './status'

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
    expect(r).toEqual({ ok: true, plan: { to: 'confirmed', payment: { ...owed, depositStatus: 'paid', paidCents: 2000 }, permission: 'bookings:manage', email: 'confirmed' } })
    const already = planOwnerAction(appt('confirmed', owed), 'deposit_received')
    expect(already.ok && already.plan.email).toBe(null)
    expect(planOwnerAction(appt('pending'), 'deposit_received').ok).toBe(false)
  })

  it('maps actions to status, permission and email', () => {
    expect(planOwnerAction(appt('pending'), 'confirm')).toEqual({ ok: true, plan: { to: 'confirmed', payment: null, permission: 'bookings:manage', email: 'confirmed' } })
    expect(planOwnerAction(appt('pending'), 'decline')).toMatchObject({ plan: { to: 'declined', email: 'declined' } })
    expect(planOwnerAction(appt('confirmed'), 'cancel')).toMatchObject({ plan: { to: 'canceled', permission: 'bookings:cancel', email: 'canceled' } })
    expect(planOwnerAction(appt('confirmed'), 'no_show')).toMatchObject({ plan: { to: 'no_show', email: null } })
    expect(planOwnerAction(appt('canceled'), 'reopen')).toMatchObject({ plan: { to: 'pending', permission: 'bookings:cancel', email: null } })
    expect(planOwnerAction(appt('completed'), 'cancel').ok).toBe(false)
    expect(planOwnerAction(appt('confirmed'), 'mark_ready').ok).toBe(false)
  })

  it('lets an order be marked ready (emailing the customer), then completed', () => {
    const order = (status: Parameters<typeof ownerActions>[0]['status']) => ({ status, type: 'preorder' as const, payment: noDeposit })
    expect(ownerActions(order('confirmed'))).toEqual(['mark_ready', 'complete', 'cancel'])
    expect(ownerActions(order('ready'))).toEqual(['complete', 'cancel'])
    expect(planOwnerAction(order('confirmed'), 'mark_ready')).toEqual({ ok: true, plan: { to: 'ready', payment: null, permission: 'bookings:manage', email: 'ready' } })
    expect(planOwnerAction(order('ready'), 'complete')).toMatchObject({ plan: { to: 'completed', email: null } })
    expect(planOwnerAction(order('confirmed'), 'no_show').ok).toBe(false)
  })

  it('gives each status a badge tone', () => {
    expect(statusTone('pending')).toBe('warning')
    expect(statusTone('confirmed')).toBe('success')
    expect(statusTone('no_show')).toBe('danger')
    expect(statusTone('canceled')).toBe('neutral')
  })
})
