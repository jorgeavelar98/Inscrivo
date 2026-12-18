import { describe, expect, it } from 'vitest'
import { BOOKING_STATUSES } from '@/lib/booking/status'
import { ALL_CARDS, CARD_MAX_CENTS, CARD_MIN_CENTS, NO_CARDS, cardChargeable, cardOffered, cardPayable, paymentPurpose, payStep, sessionPayable, type CardAcceptance, type OwedInput } from './owed'

const now = new Date('2026-12-14T12:00:00Z')
const booking: OwedInput = {
  status: 'pending',
  payment: { method: null, depositCents: 2000, depositStatus: 'awaiting', paidCents: 0 },
  endsAt: '2026-12-20T12:00:00Z',
  isEstimate: false,
}
/** The owner turned the card switch off: a hold still finishes, nothing new is asked by card */
const SWITCH_OFF: CardAcceptance = { hold: true, later: false }

describe('cardPayable, while the business takes cards', () => {
  it('asks a held booking for its deposit', () => {
    expect(cardPayable({ ...booking, status: 'awaiting_payment' }, ALL_CARDS, now)).toEqual({ purpose: 'hold', cents: 2000 })
  })

  it('asks a placed booking for a deposit still owed, until it ends', () => {
    expect(cardPayable(booking, ALL_CARDS, now)).toEqual({ purpose: 'later', cents: 2000 })
    expect(cardPayable({ ...booking, status: 'confirmed', payment: { ...booking.payment!, paidCents: 500 } }, ALL_CARDS, now)).toEqual({ purpose: 'later', cents: 1500 })
    expect(cardPayable({ ...booking, endsAt: '2026-12-14T11:00:00Z' }, ALL_CARDS, now)).toBeNull()
  })

  it('waits for the final price on an estimate', () => {
    expect(cardPayable({ ...booking, isEstimate: true }, ALL_CARDS, now)).toBeNull()
  })

  it('asks nothing once paid, without a deposit, or on a closed booking', () => {
    expect(cardPayable({ ...booking, payment: { ...booking.payment!, depositStatus: 'paid', paidCents: 2000 } }, ALL_CARDS, now)).toBeNull()
    expect(cardPayable({ ...booking, payment: { ...booking.payment!, depositCents: 0, depositStatus: 'not_required' } }, ALL_CARDS, now)).toBeNull()
    expect(cardPayable({ ...booking, payment: null }, ALL_CARDS, now)).toBeNull()
    expect(cardPayable({ ...booking, status: 'canceled' }, ALL_CARDS, now)).toBeNull()
    expect(cardPayable({ ...booking, status: 'completed' }, ALL_CARDS, now)).toBeNull()
  })
})

describe('cardPayable, once the business can’t take card money at all (locked, suspended, a plan without deposits)', () => {
  it('refuses a held booking too, whatever its switch: no new card money', () => {
    expect(cardPayable({ ...booking, status: 'awaiting_payment' }, NO_CARDS, now)).toBeNull()
    for (const status of ['pending', 'confirmed', 'ready'] as const) expect(cardPayable({ ...booking, status }, NO_CARDS, now), status).toBeNull()
  })

  it('still knows what would be owed, so a page can say why it isn’t', () => {
    expect(cardPayable({ ...booking, status: 'awaiting_payment' }, ALL_CARDS, now)).toEqual({ purpose: 'hold', cents: 2000 })
  })
})

describe('cardOffered', () => {
  it('offers card on a new booking only when whatever it becomes is accepted', () => {
    expect(cardOffered(ALL_CARDS)).toBe(true)
    expect(cardOffered(SWITCH_OFF)).toBe(false)
    expect(cardOffered(NO_CARDS)).toBe(false)
  })
})

describe('cardPayable, once the business stops taking cards', () => {
  it('still lets a held booking finish paying: card was offered when it was placed', () => {
    expect(cardPayable({ ...booking, status: 'awaiting_payment' }, SWITCH_OFF, now)).toEqual({ purpose: 'hold', cents: 2000 })
  })

  it('stops offering a deposit owed later by card', () => {
    for (const status of ['pending', 'confirmed', 'ready'] as const) expect(cardPayable({ ...booking, status }, SWITCH_OFF, now), status).toBeNull()
  })

  it('asks nothing it would not ask anyway', () => {
    expect(cardPayable({ ...booking, payment: null }, SWITCH_OFF, now)).toBeNull()
    expect(cardPayable({ ...booking, status: 'canceled' }, SWITCH_OFF, now)).toBeNull()
  })
})

describe('cardChargeable', () => {
  it('takes what Stripe can charge, and nothing else', () => {
    expect(cardChargeable(CARD_MIN_CENTS)).toBe(true)
    expect(cardChargeable(CARD_MAX_CENTS)).toBe(true)
    expect(cardChargeable(CARD_MIN_CENTS - 1)).toBe(false)
    expect(cardChargeable(CARD_MAX_CENTS + 1)).toBe(false)
    expect(cardChargeable(0)).toBe(false)
    expect(cardChargeable(100.5)).toBe(false)
  })

  it('leaves a deposit too small for a card to the business, held or owed later', () => {
    const small = { method: null, depositCents: 40, depositStatus: 'awaiting' as const, paidCents: 0 }
    expect(cardPayable({ ...booking, payment: small }, ALL_CARDS, now)).toBeNull()
    expect(cardPayable({ ...booking, status: 'awaiting_payment', payment: small }, ALL_CARDS, now)).toBeNull()
    // What's left after part was paid counts, not the whole deposit
    expect(cardPayable({ ...booking, payment: { ...small, depositCents: 2000, paidCents: 1970 } }, ALL_CARDS, now)).toBeNull()
  })
})

describe('paymentPurpose', () => {
  it('places a held or expired hold, and pays later on every other status', () => {
    const purposes = Object.fromEntries(BOOKING_STATUSES.map((s) => [s, paymentPurpose(s)]))
    expect(purposes).toMatchObject({ awaiting_payment: 'hold', expired: 'hold', pending: 'later', confirmed: 'later', ready: 'later', completed: 'later' })
  })
})

describe('sessionPayable', () => {
  const later = { ...booking, status: 'confirmed' as const, holdExpiresAt: null }
  const hold = { ...booking, status: 'awaiting_payment' as const, holdExpiresAt: '2026-12-14T12:30:00Z' }

  it('keeps a session open while the booking owes exactly its amount', () => {
    expect(sessionPayable(later, 2000, ALL_CARDS, now)).toBe(true)
    expect(sessionPayable({ ...later, status: 'ready' }, 2000, ALL_CARDS, now)).toBe(true)
    expect(sessionPayable(hold, 2000, ALL_CARDS, now)).toBe(true)
  })

  it('closes it once the amount owed changed or nothing is owed', () => {
    // The price changed, so the deposit did
    expect(sessionPayable(later, 1500, ALL_CARDS, now)).toBe(false)
    // The owner marked the deposit received (Zelle)
    expect(sessionPayable({ ...later, payment: { ...later.payment!, depositStatus: 'paid', paidCents: 2000 } }, 2000, ALL_CARDS, now)).toBe(false)
    // Canceled, declined, completed, or an estimate waiting for its price
    for (const status of ['canceled', 'declined', 'completed'] as const) expect(sessionPayable({ ...later, status }, 2000, ALL_CARDS, now), status).toBe(false)
    expect(sessionPayable({ ...later, isEstimate: true }, 2000, ALL_CARDS, now)).toBe(false)
    expect(sessionPayable(later, null, ALL_CARDS, now)).toBe(false)
  })

  it('closes a pay-later session once the business stops taking cards, and keeps a hold session', () => {
    expect(sessionPayable(later, 2000, SWITCH_OFF, now)).toBe(false)
    expect(sessionPayable({ ...later, status: 'pending' }, 2000, SWITCH_OFF, now)).toBe(false)
    expect(sessionPayable(hold, 2000, SWITCH_OFF, now)).toBe(true)
  })

  it('closes a hold session too once the business can’t take card money (locked, suspended)', () => {
    expect(sessionPayable(hold, 2000, NO_CARDS, now)).toBe(false)
    expect(sessionPayable(hold, 2000, { hold: false, later: true }, now)).toBe(false)
  })

  it('closes a hold session once the hold has ended', () => {
    expect(sessionPayable({ ...hold, holdExpiresAt: '2026-12-14T11:59:00Z' }, 2000, ALL_CARDS, now)).toBe(false)
    expect(sessionPayable({ ...hold, holdExpiresAt: null }, 2000, ALL_CARDS, now)).toBe(false)
    expect(sessionPayable({ ...hold, status: 'expired' }, 2000, ALL_CARDS, now)).toBe(false)
  })
})

describe('payStep: where a booking’s payment goes for its customer', () => {
  const held: OwedInput = { ...booking, status: 'awaiting_payment' }

  it('is the card payment while the business takes it', () => {
    expect(payStep(held, ALL_CARDS, now)).toEqual({ kind: 'pay', owed: { purpose: 'hold', cents: 2000 } })
    expect(payStep(booking, ALL_CARDS, now)).toEqual({ kind: 'pay', owed: { purpose: 'later', cents: 2000 } })
  })

  // The review's finding: a locked business's held booking had no link to the pay page that tells
  // the customer why and lets the time go, so they saw "awaiting payment" with nothing to tap
  it('still leads a held booking to its pay page when the business can’t take card money now', () => {
    expect(payStep(held, NO_CARDS, now)).toEqual({ kind: 'held', owed: { purpose: 'hold', cents: 2000 } })
    expect(payStep(held, { hold: false, later: true }, now)).toMatchObject({ kind: 'held' })
  })

  it('leads nowhere for a deposit owed later that can’t be paid by card, or nothing owed', () => {
    expect(payStep(booking, SWITCH_OFF, now)).toBeNull()
    expect(payStep(booking, NO_CARDS, now)).toBeNull()
    expect(payStep({ ...held, payment: { ...held.payment!, depositStatus: 'paid', paidCents: 2000 } }, NO_CARDS, now)).toBeNull()
  })

  it('agrees with cardPayable whenever it says pay, for every status', () => {
    for (const status of BOOKING_STATUSES)
      for (const acceptance of [ALL_CARDS, NO_CARDS, SWITCH_OFF]) {
        const step = payStep({ ...booking, status }, acceptance, now)
        expect(step?.kind === 'pay' ? step.owed : null).toEqual(cardPayable({ ...booking, status }, acceptance, now))
      }
  })
})
