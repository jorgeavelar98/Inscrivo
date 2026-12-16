import { describe, expect, it } from 'vitest'
import { decideCollection, type DepositChoice } from '@/lib/booking/plan'
import { bookingSettingsSchema } from '@/lib/booking/settings'
import { holdUntil, refuseUnofferedChoice } from './choice'

const zelle = { enabled: true, handle: 'pay@example.com', instructions: '' }
/** The deposit the server plans for this request: what refuseUnofferedChoice checks the pick against */
function planned(opts: { cents?: number; card?: boolean; manual?: boolean; cardAvailable?: boolean; afterQuote?: boolean; choice: DepositChoice | null }) {
  const settings = bookingSettingsSchema.parse({ payments: { card: opts.card ?? false, ...(opts.manual ? { zelle } : {}) } })
  return decideCollection({ depositCents: opts.cents ?? 2000, approval: false, settings, cardAvailable: opts.cardAvailable ?? true, afterQuote: opts.afterQuote, choice: opts.choice }).deposit
}
const check = (opts: Parameters<typeof planned>[0]) => () => refuseUnofferedChoice(planned(opts), opts.choice)

describe('holdUntil', () => {
  const now = new Date('2031-01-01T12:00:00Z')
  it('holds a card booking at least as long as Checkout needs, plus slack and grace', () => {
    expect(holdUntil('awaiting_payment', 15, now)).toBe('2031-01-01T12:38:00.000Z')
    expect(holdUntil('awaiting_payment', 60, now)).toBe('2031-01-01T13:08:00.000Z')
  })
  it('sets no hold for anything not waiting for payment', () => {
    expect(holdUntil('pending', 15, now)).toBeNull()
    expect(holdUntil('confirmed', 15, now)).toBeNull()
  })
})

describe('refuseUnofferedChoice', () => {
  it('accepts a pick the business offers, or no pick', () => {
    expect(check({ card: true, manual: true, choice: 'card' })).not.toThrow()
    expect(check({ card: true, manual: true, choice: 'manual' })).not.toThrow()
    expect(check({ manual: true, choice: null })).not.toThrow()
  })
  it('refuses card when the business does not take cards (a forged or stale request)', () => {
    expect(check({ manual: true, choice: 'card' })).toThrow('payment_changed')
    expect(check({ card: true, choice: 'manual' })).toThrow('payment_changed')
  })
  it('refuses card when nothing can collect the deposit now, instead of booking it as "collected later"', () => {
    // Stripe stopped charging while the customer was on the deposit step of a card-only business
    expect(check({ card: true, cardAvailable: false, choice: 'card' })).toThrow('payment_changed')
    // Too little for a card charge
    expect(check({ card: true, cents: 40, choice: 'card' })).toThrow('payment_changed')
    expect(check({ card: true, afterQuote: true, choice: 'card' })).toThrow('payment_changed')
  })
  it('ignores a pick when there is no deposit to pay', () => {
    expect(check({ card: true, cents: 0, choice: 'card' })).not.toThrow()
  })
})
