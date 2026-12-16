import { describe, expect, it } from 'vitest'
import { BOOKING_RULE_KEYS, bookingRulesSchema, bookingSettingsSchema, mergeBookingRules, parseBookingSettings } from './settings'

const pickRules = (overrides: Record<string, unknown> = {}) => {
  const all = bookingSettingsSchema.parse({})
  return { ...Object.fromEntries(BOOKING_RULE_KEYS.map((k) => [k, all[k]])), ...overrides }
}

describe('booking rules', () => {
  it('accepts the defaults', () => {
    expect(bookingRulesSchema.safeParse(pickRules()).success).toBe(true)
  })

  it('needs a real refund amount when refunds are allowed', () => {
    const issue = (depositRefund: unknown) => bookingRulesSchema.safeParse(pickRules({ depositRefund })).error?.issues[0]?.message
    expect(issue({ allowed: true, amount: 'percent', value: 0 })).toBe('refundPercent')
    expect(issue({ allowed: true, amount: 'percent', value: 101 })).toBe('refundPercent')
    expect(issue({ allowed: true, amount: 'fixed', value: 0 })).toBe('refundFixed')
    expect(issue({ allowed: false, amount: 'fixed', value: 0 })).toBeUndefined()
    expect(issue({ allowed: true, amount: 'percent', value: 50 })).toBeUndefined()
  })

  it('refunds the full deposit inside the window by default', () => {
    expect(parseBookingSettings({}).depositRefund).toEqual({ allowed: true, amount: 'full', value: 0 })
  })

  it('needs a real deposit amount', () => {
    const issue = (deposit: unknown) => bookingRulesSchema.safeParse(pickRules({ deposit })).error?.issues[0]?.message
    expect(issue({ type: 'fixed', value: 50 })).toBe('depositFixed')
    expect(issue({ type: 'percent', value: 0 })).toBe('depositPercent')
    expect(issue({ type: 'percent', value: 101 })).toBe('depositPercent')
    expect(issue({ type: 'percent', value: 25 })).toBeUndefined()
    expect(issue({ type: 'full', value: 0 })).toBeUndefined()
  })

  it('needs a handle for Zelle, Venmo and Cash App, but not cash', () => {
    const payments = bookingSettingsSchema.parse({}).payments
    const withMethod = (method: string, handle: string) => pickRules({ payments: { ...payments, [method]: { enabled: true, handle, instructions: '' } } })
    expect(bookingRulesSchema.safeParse(withMethod('venmo', '')).error?.issues[0]?.path).toEqual(['payments', 'venmo', 'handle'])
    expect(bookingRulesSchema.safeParse(withMethod('venmo', '@tina')).success).toBe(true)
    expect(bookingRulesSchema.safeParse(withMethod('cash', '')).success).toBe(true)
  })

  it('refuses two policies with the same title', () => {
    const policies = [{ key: 'a', title: 'Late', body: 'x' }, { key: 'b', title: ' late', body: 'y' }]
    expect(bookingRulesSchema.safeParse(pickRules({ policies })).success).toBe(false)
  })

  it('keeps settings the tab does not edit', () => {
    const stored = parseBookingSettings({ holdMinutes: 30, preorderLeadTimeMin: 600 })
    const merged = mergeBookingRules(stored, bookingRulesSchema.parse(pickRules({ dailyCap: 6, reminderHoursBefore: [48, 2] })))
    expect(merged.holdMinutes).toBe(30)
    expect(merged.preorderLeadTimeMin).toBe(600)
    expect(merged.reminderHoursBefore).toEqual([48, 2])
    expect(merged.dailyCap).toBe(6)
  })

  it('defaults stored settings to blocking late cancels and letting requests be withdrawn', () => {
    const stored = parseBookingSettings({ cancellationWindowHours: 48 })
    expect(stored.lateCancel).toBe('block')
    expect(stored.requestWithdraw).toBe('anytime')
    expect(stored.reminderHoursBefore).toEqual([24])
  })

  it('refuses the same reminder time twice', () => {
    expect(bookingRulesSchema.safeParse(pickRules({ reminderHoursBefore: [24, 24] })).success).toBe(false)
    expect(bookingRulesSchema.safeParse(pickRules({ reminderHoursBefore: [] })).success).toBe(true)
  })
})
