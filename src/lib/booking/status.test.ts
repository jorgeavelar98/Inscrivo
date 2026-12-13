import { describe, expect, it } from 'vitest'
import { availableActions, initialStatus, planTransition, withinCustomerWindow } from './status'

describe('planTransition', () => {
  it('moves pending appointments through confirmation', () => {
    expect(planTransition({ status: 'pending', type: 'appointment' }, 'confirm', 'owner')).toEqual({ ok: true, to: 'confirmed' })
    expect(planTransition({ status: 'confirmed', type: 'appointment' }, 'confirm', 'owner')).toMatchObject({ ok: false, reason: 'wrong_status' })
  })

  it('only lets preorders become ready', () => {
    expect(planTransition({ status: 'confirmed', type: 'preorder' }, 'mark_ready', 'owner').ok).toBe(true)
    expect(planTransition({ status: 'confirmed', type: 'appointment' }, 'mark_ready', 'owner')).toMatchObject({ reason: 'wrong_type' })
  })

  it('keeps customers to cancelling', () => {
    expect(planTransition({ status: 'confirmed', type: 'appointment' }, 'cancel', 'customer').ok).toBe(true)
    expect(planTransition({ status: 'pending', type: 'appointment' }, 'confirm', 'customer')).toMatchObject({ reason: 'not_allowed' })
  })

  it('routes a paid hold by approval mode', () => {
    expect(planTransition({ status: 'awaiting_payment', type: 'appointment' }, 'payment_received', 'system')).toEqual({ ok: true, to: 'confirmed' })
    expect(planTransition({ status: 'awaiting_payment', type: 'appointment' }, 'payment_received', 'system', { requiresApproval: true })).toEqual({ ok: true, to: 'pending' })
  })
})

describe('availableActions', () => {
  it('lists owner actions for the current status', () => {
    expect(availableActions({ status: 'pending', type: 'appointment' })).toEqual(['confirm', 'decline', 'cancel'])
    expect(availableActions({ status: 'confirmed', type: 'preorder' })).toEqual(['mark_ready', 'complete', 'cancel'])
    expect(availableActions({ status: 'canceled', type: 'appointment' })).toEqual(['reopen'])
  })
})

describe('initialStatus / withinCustomerWindow', () => {
  it('decides the first status', () => {
    expect(initialStatus({ holdForPayment: true, requiresApproval: false })).toBe('awaiting_payment')
    expect(initialStatus({ holdForPayment: false, requiresApproval: true })).toBe('pending')
    expect(initialStatus({ holdForPayment: false, requiresApproval: false })).toBe('confirmed')
  })

  it('checks the cancellation window', () => {
    const now = new Date('2027-03-09T12:00:00Z')
    expect(withinCustomerWindow('2027-03-10T13:00:00Z', 24, now)).toBe(true)
    expect(withinCustomerWindow('2027-03-10T11:00:00Z', 24, now)).toBe(false)
  })
})
