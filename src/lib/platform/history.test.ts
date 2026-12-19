import { describe, expect, it } from 'vitest'
import { describeEntry, describeKey } from './history'

describe('describeEntry', () => {
  it('words a platform change by column, each from and to', () => {
    expect(describeEntry({ action: 'platform.settings', details: { lockout_days: { from: 14, to: 1 }, stripe_tax: { from: false, to: true }, billing_livemode: { from: true, to: false } } })).toEqual({
      title: 'Platform settings',
      note: null,
      changes: [
        { label: 'Lockout days', from: '14 days', to: '1 day' },
        { label: 'Stripe Tax', from: 'Off', to: 'On' },
        { label: 'Billing mode', from: 'Live', to: 'Test' },
      ],
    })
  })

  it('reads entries written before Phase 9: camelCase keys, and a billing number with {from, to} at the top', () => {
    expect(describeEntry({ action: 'platform.settings', details: { lockoutDays: { from: 14, to: 7 } } }).changes).toEqual([{ label: 'Lockout days', from: '14 days', to: '7 days' }])
    expect(describeEntry({ action: 'operator.billing.deposit_fee_bps', details: { from: 0, to: 250 } })).toEqual({ title: 'Billing settings', note: null, changes: [{ label: 'Card deposit fee', from: '0%', to: '2.5%' }] })
    expect(describeEntry({ action: 'operator.billing.lock_takes_site_down', details: { from: null, to: true } }).changes).toEqual([{ label: 'Lock takes the site down', from: 'Default', to: 'On' }])
  })

  it('words a business’s own switches, an override going back to the plan default included', () => {
    expect(describeEntry({ action: 'business.settings', details: { 'entitlements.booking': { from: null, to: false }, 'entitlements.staffCount': { from: 3, to: null }, status: { from: 'active', to: 'suspended' } } }).changes).toEqual([
      { label: 'Booking and preorders', from: 'Default', to: 'Off' },
      { label: 'Staff limit', from: '3', to: 'Plan default' },
      { label: 'Status', from: 'Active', to: 'Suspended' },
    ])
  })

  it('words billing moves as a note', () => {
    expect(describeEntry({ action: 'operator.billing.offer', details: { plan: 'custom', monthlyCents: 4900, setupCents: null } })).toMatchObject({ title: 'Offer set', note: 'Custom · $49/month, no setup fee' })
    expect(describeEntry({ action: 'operator.billing.offer', details: { plan: 'standard', monthlyCents: null, setupCents: null } }).note).toBe('Standard · no setup fee')
    expect(describeEntry({ action: 'operator.billing.comp', details: { plan: 'pro' } })).toMatchObject({ title: 'Marked comped', note: 'Pro' })
    expect(describeEntry({ action: 'operator.billing.cancel', details: { subscription: 'sub_1', when: 'now' } })).toMatchObject({ title: 'Subscription canceled now', note: 'sub_1' })
    expect(describeEntry({ action: 'operators.add', details: { email: 'a@b.co' } })).toMatchObject({ title: 'Operator added', note: 'a@b.co' })
  })

  it('lists, empty values and unknown keys still read', () => {
    expect(describeEntry({ action: 'platform.settings', details: { alert_emails: { from: [], to: ['a@b.co', 'c@d.co'] }, support_email: { from: null, to: 'help@x.co' } } }).changes).toEqual([
      { label: 'Alert recipients', from: 'None', to: 'a@b.co, c@d.co' },
      { label: 'Support email', from: 'Not set', to: 'help@x.co' },
    ])
    expect(describeKey('something_new').label).toBe('something_new')
    expect(describeEntry({ action: 'weird.thing', details: 'not an object' })).toEqual({ title: 'weird.thing', note: null, changes: [] })
  })
})
