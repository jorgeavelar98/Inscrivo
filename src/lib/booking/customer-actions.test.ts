import { describe, expect, it } from 'vitest'
import { customerActionsFor, planCustomerAction, type CustomerRow, type CustomerRules } from './manage'
import { bookingSettingsSchema } from './settings'
import type { PaymentSnapshot } from './status'

const now = new Date('2027-03-01T12:00:00Z')
const hoursFromNow = (h: number) => new Date(now.getTime() + h * 3_600_000).toISOString()
const defaults = bookingSettingsSchema.parse({})
const rules = (over: Partial<CustomerRules> = {}): CustomerRules => ({
  cancellationWindowHours: defaults.cancellationWindowHours,
  lateCancel: defaults.lateCancel,
  requestWithdraw: defaults.requestWithdraw,
  allowCustomerReschedule: defaults.allowCustomerReschedule,
  depositRefund: defaults.depositRefund,
  access: { cancel: null, reschedule: null },
  ...over,
})
const noDeposit: PaymentSnapshot = { method: null, depositCents: 0, depositStatus: 'not_required', paidCents: 0 }
const cardPaid: PaymentSnapshot = { method: 'card', depositCents: 2000, depositStatus: 'paid', paidCents: 2000 }
const card = { paidCents: 2000, refundedCents: 0, refundableCents: 2000 }
const row = (over: Partial<CustomerRow> = {}): CustomerRow => ({ status: 'confirmed', type: 'appointment', startsAt: hoursFromNow(72), payment: noDeposit, card: null, ...over })

describe('customer cancel', () => {
  it('cancels inside the window and refunds the card deposit by the business rule', () => {
    expect(planCustomerAction(row({ payment: cardPaid, card }), 'cancel', rules(), now)).toEqual({
      ok: true,
      plan: { action: 'cancel', to: 'canceled', refundCents: 2000, late: false, withdraw: false, keptByHandCents: 0 },
    })
    const half = planCustomerAction(row({ payment: cardPaid, card }), 'cancel', rules({ depositRefund: { allowed: true, amount: 'percent', value: 50 } }), now)
    expect(half.ok && half.plan.refundCents).toBe(1000)
    const none = planCustomerAction(row({ payment: cardPaid, card }), 'cancel', rules({ depositRefund: { allowed: false, amount: 'full', value: 0 } }), now)
    expect(none.ok && none.plan.refundCents).toBe(0)
  })

  it('never refunds more than is still refundable (a refund already set aside)', () => {
    const partly = { paidCents: 2000, refundedCents: 500, refundableCents: 1000 }
    const r = planCustomerAction(row({ payment: cardPaid, card: partly }), 'cancel', rules(), now)
    expect(r.ok && r.plan.refundCents).toBe(1000)
  })

  it('blocks a late cancel by default, and allows it with nothing refunded when the business says so', () => {
    const late = row({ startsAt: hoursFromNow(10), payment: cardPaid, card })
    expect(planCustomerAction(late, 'cancel', rules(), now)).toEqual({ ok: false, reason: 'outside_window' })
    expect(planCustomerAction(late, 'cancel', rules({ lateCancel: 'allow' }), now)).toEqual({
      ok: true,
      plan: { action: 'cancel', to: 'canceled', refundCents: 0, late: true, withdraw: false, keptByHandCents: 0 },
    })
  })

  it('treats the window edge as inside it', () => {
    expect(planCustomerAction(row({ startsAt: hoursFromNow(24) }), 'cancel', rules(), now).ok).toBe(true)
    expect(planCustomerAction(row({ startsAt: hoursFromNow(23.99) }), 'cancel', rules(), now).ok).toBe(false)
  })

  it('lets a request be withdrawn any time before it starts, refunded in full, by default', () => {
    const request = row({ status: 'pending', startsAt: hoursFromNow(2), payment: cardPaid, card })
    expect(planCustomerAction(request, 'cancel', rules({ depositRefund: { allowed: false, amount: 'full', value: 0 } }), now)).toEqual({
      ok: true,
      plan: { action: 'cancel', to: 'canceled', refundCents: 2000, late: false, withdraw: true, keptByHandCents: 0 },
    })
  })

  it('holds a request to the window and refund rule when the business chooses so', () => {
    const request = row({ status: 'pending', startsAt: hoursFromNow(2), payment: cardPaid, card })
    expect(planCustomerAction(request, 'cancel', rules({ requestWithdraw: 'window' }), now)).toEqual({ ok: false, reason: 'outside_window' })
    const early = planCustomerAction({ ...request, startsAt: hoursFromNow(72) }, 'cancel', rules({ requestWithdraw: 'window', depositRefund: { allowed: true, amount: 'fixed', value: 500 } }), now)
    expect(early.ok && early.plan).toMatchObject({ refundCents: 500, withdraw: true, late: false })
  })

  it('tells the owner about a deposit received by hand, which is theirs to return', () => {
    const zelle: PaymentSnapshot = { method: null, depositCents: 2000, depositStatus: 'paid', paidCents: 2000 }
    const r = planCustomerAction(row({ payment: zelle }), 'cancel', rules(), now)
    expect(r.ok && r.plan).toMatchObject({ refundCents: 0, keptByHandCents: 2000 })
  })

  it('cancels orders too, but not once ready', () => {
    expect(planCustomerAction(row({ type: 'preorder' }), 'cancel', rules(), now).ok).toBe(true)
    expect(planCustomerAction(row({ type: 'preorder', status: 'ready' }), 'cancel', rules(), now)).toEqual({ ok: false, reason: 'not_allowed' })
  })

  it('refuses held, closed, quote and started bookings', () => {
    for (const status of ['awaiting_payment', 'canceled', 'declined', 'expired', 'completed', 'no_show'] as const) {
      expect(planCustomerAction(row({ status }), 'cancel', rules(), now)).toEqual({ ok: false, reason: 'not_allowed' })
    }
    expect(planCustomerAction(row({ type: 'quote' }), 'cancel', rules(), now)).toEqual({ ok: false, reason: 'not_allowed' })
    expect(planCustomerAction(row({ startsAt: now.toISOString() }), 'cancel', rules({ lateCancel: 'allow' }), now)).toEqual({ ok: false, reason: 'started' })
    expect(planCustomerAction(row({ status: 'pending', startsAt: hoursFromNow(-1) }), 'cancel', rules(), now)).toEqual({ ok: false, reason: 'started' })
  })
})

describe('customer reschedule', () => {
  it('moves appointments inside the window', () => {
    expect(planCustomerAction(row(), 'reschedule', rules(), now)).toEqual({ ok: true, plan: { action: 'reschedule' } })
    expect(planCustomerAction(row({ status: 'pending' }), 'reschedule', rules(), now).ok).toBe(true)
  })

  it('never moves a booking after the window, whatever the cancel settings', () => {
    const late = row({ startsAt: hoursFromNow(10) })
    expect(planCustomerAction(late, 'reschedule', rules({ lateCancel: 'allow' }), now)).toEqual({ ok: false, reason: 'outside_window' })
    expect(planCustomerAction({ ...late, status: 'pending' }, 'reschedule', rules(), now)).toEqual({ ok: false, reason: 'outside_window' })
  })

  it('follows the business switch, and leaves orders to cancel only', () => {
    expect(planCustomerAction(row(), 'reschedule', rules({ allowCustomerReschedule: false }), now)).toEqual({ ok: false, reason: 'reschedule_off' })
    expect(planCustomerAction(row({ type: 'preorder' }), 'reschedule', rules(), now)).toEqual({ ok: false, reason: 'orders_cancel_only' })
  })

  it('waits while the business’s own account is paused, but still lets them cancel', () => {
    const paused = rules({ access: { cancel: null, reschedule: 'paused' } })
    expect(planCustomerAction(row(), 'reschedule', paused, now)).toEqual({ ok: false, reason: 'paused' })
    // Cancelling is the customer's money, not the business's service: it keeps working, refund and all
    expect(planCustomerAction(row({ payment: cardPaid, card }), 'cancel', paused, now)).toEqual({
      ok: true,
      plan: { action: 'cancel', to: 'canceled', refundCents: 2000, late: false, withdraw: false, keptByHandCents: 0 },
    })
    expect(customerActionsFor(row(), paused, now)).toEqual({ cancel: { ok: true, plan: { action: 'cancel', to: 'canceled', refundCents: 0, late: false, withdraw: false, keptByHandCents: 0 } }, reschedule: { ok: false, reason: 'paused' } })
  })

  it('takes the business’s own answer for each action before the booking’s (plan, suspension)', () => {
    expect(planCustomerAction(row(), 'reschedule', rules({ access: { cancel: null, reschedule: 'not_offered' } }), now)).toEqual({ ok: false, reason: 'not_offered' })
    expect(planCustomerAction(row(), 'cancel', rules({ access: { cancel: 'unavailable', reschedule: 'unavailable' } }), now)).toEqual({ ok: false, reason: 'unavailable' })
    // The booking's own facts still come first: an order is cancel-only whatever the business says
    expect(planCustomerAction(row({ type: 'preorder' }), 'reschedule', rules({ access: { cancel: null, reschedule: 'not_offered' } }), now)).toEqual({ ok: false, reason: 'orders_cancel_only' })
  })

  it('lists both actions with their reasons', () => {
    const late = customerActionsFor(row({ startsAt: hoursFromNow(5) }), rules(), now)
    expect(late).toEqual({ cancel: { ok: false, reason: 'outside_window' }, reschedule: { ok: false, reason: 'outside_window' } })
  })
})
