import { describe, expect, it } from 'vitest'
import { BOOKING_STATUSES } from '@/lib/booking/status'
import { CARD_MAX_CENTS, CARD_MIN_CENTS, cardChargeable, cardPayable, paymentPurpose, sessionPayable, type OwedInput } from './owed'

const now = new Date('2026-12-14T12:00:00Z')
const booking: OwedInput = {
  status: 'pending',
  payment: { method: null, depositCents: 2000, depositStatus: 'awaiting', paidCents: 0 },
  endsAt: '2026-12-20T12:00:00Z',
  isEstimate: false,
}

describe('cardPayable, while the business takes cards', () => {
  it('asks a held booking for its deposit', () => {
    expect(cardPayable({ ...booking, status: 'awaiting_payment' }, true, now)).toEqual({ purpose: 'hold', cents: 2000 })
  })

  it('asks a placed booking for a deposit still owed, until it ends', () => {
    expect(cardPayable(booking, true, now)).toEqual({ purpose: 'later', cents: 2000 })
    expect(cardPayable({ ...booking, status: 'confirmed', payment: { ...booking.payment!, paidCents: 500 } }, true, now)).toEqual({ purpose: 'later', cents: 1500 })
    expect(cardPayable({ ...booking, endsAt: '2026-12-14T11:00:00Z' }, true, now)).toBeNull()
  })

  it('waits for the final price on an estimate', () => {
    expect(cardPayable({ ...booking, isEstimate: true }, true, now)).toBeNull()
  })

  it('asks nothing once paid, without a deposit, or on a closed booking', () => {
    expect(cardPayable({ ...booking, payment: { ...booking.payment!, depositStatus: 'paid', paidCents: 2000 } }, true, now)).toBeNull()
    expect(cardPayable({ ...booking, payment: { ...booking.payment!, depositCents: 0, depositStatus: 'not_required' } }, true, now)).toBeNull()
    expect(cardPayable({ ...booking, payment: null }, true, now)).toBeNull()
    expect(cardPayable({ ...booking, status: 'canceled' }, true, now)).toBeNull()
    expect(cardPayable({ ...booking, status: 'completed' }, true, now)).toBeNull()
  })
})

describe('cardPayable, once the business stops taking cards', () => {
  it('still lets a held booking finish paying: card was offered when it was placed', () => {
    expect(cardPayable({ ...booking, status: 'awaiting_payment' }, false, now)).toEqual({ purpose: 'hold', cents: 2000 })
  })

  it('stops offering a deposit owed later by card', () => {
    for (const status of ['pending', 'confirmed', 'ready'] as const) expect(cardPayable({ ...booking, status }, false, now), status).toBeNull()
  })

  it('asks nothing it would not ask anyway', () => {
    expect(cardPayable({ ...booking, payment: null }, false, now)).toBeNull()
    expect(cardPayable({ ...booking, status: 'canceled' }, false, now)).toBeNull()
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
    expect(cardPayable({ ...booking, payment: small }, true, now)).toBeNull()
    expect(cardPayable({ ...booking, status: 'awaiting_payment', payment: small }, true, now)).toBeNull()
    // What's left after part was paid counts, not the whole deposit
    expect(cardPayable({ ...booking, payment: { ...small, depositCents: 2000, paidCents: 1970 } }, true, now)).toBeNull()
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
    expect(sessionPayable(later, 2000, true, now)).toBe(true)
    expect(sessionPayable({ ...later, status: 'ready' }, 2000, true, now)).toBe(true)
    expect(sessionPayable(hold, 2000, true, now)).toBe(true)
  })

  it('closes it once the amount owed changed or nothing is owed', () => {
    // The price changed, so the deposit did
    expect(sessionPayable(later, 1500, true, now)).toBe(false)
    // The owner marked the deposit received (Zelle)
    expect(sessionPayable({ ...later, payment: { ...later.payment!, depositStatus: 'paid', paidCents: 2000 } }, 2000, true, now)).toBe(false)
    // Canceled, declined, completed, or an estimate waiting for its price
    for (const status of ['canceled', 'declined', 'completed'] as const) expect(sessionPayable({ ...later, status }, 2000, true, now), status).toBe(false)
    expect(sessionPayable({ ...later, isEstimate: true }, 2000, true, now)).toBe(false)
    expect(sessionPayable(later, null, true, now)).toBe(false)
  })

  it('closes a pay-later session once the business stops taking cards, and keeps a hold session', () => {
    expect(sessionPayable(later, 2000, false, now)).toBe(false)
    expect(sessionPayable({ ...later, status: 'pending' }, 2000, false, now)).toBe(false)
    expect(sessionPayable(hold, 2000, false, now)).toBe(true)
  })

  it('closes a hold session once the hold has ended', () => {
    expect(sessionPayable({ ...hold, holdExpiresAt: '2026-12-14T11:59:00Z' }, 2000, true, now)).toBe(false)
    expect(sessionPayable({ ...hold, holdExpiresAt: null }, 2000, true, now)).toBe(false)
    expect(sessionPayable({ ...hold, status: 'expired' }, 2000, true, now)).toBe(false)
  })
})
