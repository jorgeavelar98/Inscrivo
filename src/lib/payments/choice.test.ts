import { describe, expect, it } from 'vitest'
import { decideCollection, type DepositCollection } from '@/lib/booking/plan'
import { bookingSettingsSchema } from '@/lib/booking/settings'
import { holdUntil, pickShown, refuseChangedCollection } from './choice'

const zelle = { enabled: true, handle: 'pay@example.com', instructions: '' }
/** The deposit the server plans now for a submit whose page showed `shown`, as the submit actions do */
function planned(opts: { cents?: number; card?: boolean; manual?: boolean; cardAvailable?: boolean; afterQuote?: boolean; shown: DepositCollection }) {
  const settings = bookingSettingsSchema.parse({ payments: { card: opts.card ?? false, ...(opts.manual ? { zelle } : {}) } })
  return decideCollection({ depositCents: opts.cents ?? 2000, approval: false, settings, cardAvailable: opts.cardAvailable ?? true, afterQuote: opts.afterQuote, choice: pickShown(opts.shown) }).deposit
}
const check = (opts: Parameters<typeof planned>[0]) => () => refuseChangedCollection(planned(opts), opts.shown)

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

describe('refuseChangedCollection', () => {
  it('books the way the page showed', () => {
    expect(check({ card: true, manual: true, shown: 'card' })).not.toThrow()
    expect(check({ card: true, manual: true, shown: 'manual' })).not.toThrow()
    expect(check({ manual: true, shown: 'manual' })).not.toThrow()
    expect(check({ shown: 'later' })).not.toThrow()
    expect(check({ card: true, afterQuote: true, shown: 'later' })).not.toThrow()
  })
  it('refuses card once the business no longer takes it, instead of booking it as "collected later"', () => {
    expect(check({ manual: true, shown: 'card' })).toThrow('payment_changed')
    expect(check({ card: true, cardAvailable: false, shown: 'card' })).toThrow('payment_changed')
    // Too little for a card charge, or the price isn't final yet
    expect(check({ card: true, cents: 40, shown: 'card' })).toThrow('payment_changed')
    expect(check({ card: true, afterQuote: true, shown: 'card' })).toThrow('payment_changed')
    expect(check({ card: true, shown: 'manual' })).toThrow('payment_changed')
  })
  it('never sends to Stripe a customer told the business collects the deposit later', () => {
    // Cards turned on after the page loaded
    expect(check({ card: true, shown: 'later' })).toThrow('payment_changed')
    expect(check({ manual: true, shown: 'later' })).toThrow('payment_changed')
  })
  it('refuses a deposit the page never showed', () => {
    expect(check({ card: true, shown: 'none' })).toThrow('payment_changed')
    expect(check({ shown: 'none' })).toThrow('payment_changed')
  })
  it('goes ahead when there is nothing to pay, whatever the page showed', () => {
    expect(check({ card: true, cents: 0, shown: 'card' })).not.toThrow()
    expect(check({ cents: 0, shown: 'none' })).not.toThrow()
  })
})
