import { describe, expect, it } from 'vitest'
import { availableActions, holdEnd, initialStatus, paymentChange, planTransition, withinCustomerWindow, type AuditEntry } from './status'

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

describe('paymentChange', () => {
  it('reads what a card payment did from its own audit entry', () => {
    const audit: AuditEntry[] = [
      { at: '2026-12-15T10:00:00Z', actor: 'customer', action: 'created', to: 'pending' },
      { at: '2026-12-15T11:00:00Z', actor: 'system', action: 'payment_received', from: 'pending', to: 'confirmed', payment_id: 'p1' },
      // Changed again later: the payment's own change stays what it was
      { at: '2026-12-15T12:00:00Z', actor: 'owner', action: 'cancel', from: 'confirmed', to: 'canceled' },
    ]
    expect(paymentChange(audit, 'p1')).toEqual({ from: 'pending', to: 'confirmed' })
    expect(paymentChange(audit, 'p2')).toBe(null)
  })
})

describe('holdEnd', () => {
  const at = '2026-12-15T12:00:00Z'
  const held = { at, actor: 'customer' as const, action: 'created' as const, to: 'awaiting_payment' as const }

  it('tells a hold the customer let go', () => {
    expect(holdEnd('canceled', [held, { at, actor: 'customer', action: 'cancel', from: 'awaiting_payment', to: 'canceled' }])).toBe('let_go')
  })

  it('tells a hold that ran out, whatever ended it', () => {
    expect(holdEnd('expired', [held, { at, actor: 'system', action: 'expire', from: 'awaiting_payment', to: 'expired' }])).toBe('ran_out')
    // Holds expired in bulk carry the same entry; none is needed to know it ran out
    expect(holdEnd('expired', [])).toBe('ran_out')
  })

  it('leaves a booking the business canceled or declined to its own page', () => {
    expect(holdEnd('canceled', [held, { at, actor: 'owner', action: 'cancel', from: 'awaiting_payment', to: 'canceled' }])).toBeNull()
    expect(holdEnd('canceled', [{ at, actor: 'owner', action: 'cancel', from: 'confirmed', to: 'canceled' }])).toBeNull()
    expect(holdEnd('declined', [{ at, actor: 'owner', action: 'decline', from: 'pending', to: 'declined' }])).toBeNull()
  })

  it('reads the latest cancel: a hold let go, reopened, then canceled by the business', () => {
    expect(holdEnd('canceled', [
      held,
      { at, actor: 'customer', action: 'cancel', from: 'awaiting_payment', to: 'canceled' },
      { at, actor: 'owner', action: 'reopen', from: 'canceled', to: 'pending' },
      { at, actor: 'owner', action: 'cancel', from: 'pending', to: 'canceled' },
    ])).toBeNull()
  })

  it('says nothing for a booking that still stands', () => {
    for (const status of ['pending', 'confirmed', 'ready', 'completed', 'awaiting_payment'] as const) expect(holdEnd(status, [held]), status).toBeNull()
  })
})
