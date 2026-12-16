import type { BookingStatus, PaymentSnapshot } from '@/lib/booking/status'

/**
 * What a booking can pay by card (pure, tested): a held booking's deposit, or a deposit paid later
 * on a booking already placed, while the business takes cards. cardPayable is the one rule, for
 * the manage page, the pay page, emails, starting a payment and every open session, so the Pay
 * button, the email's link and the charge always agree. record_card_payment enforces the same
 * rules when the money arrives.
 */

/** A booking held for its card deposit: the payment places it (record_card_payment brings an expired hold back too) */
export const HOLD_STATUSES: readonly BookingStatus[] = ['awaiting_payment', 'expired']
/** A placed booking whose deposit can still be paid by card (its pay-later session stays open) */
export const PAY_LATER_STATUSES: readonly BookingStatus[] = ['pending', 'confirmed', 'ready']

/**
 * What a payment applied to a booking was for, from the status it found the booking in
 * (record_card_payment's `from`): a hold it placed, or a deposit paid later on a placed booking.
 */
export function paymentPurpose(from: string): CardOwed['purpose'] {
  return (HOLD_STATUSES as readonly string[]).includes(from) ? 'hold' : 'later'
}

export interface OwedInput {
  status: BookingStatus
  payment: PaymentSnapshot | null
  endsAt: string | null
  /** The price isn't final yet: an estimate's deposit is asked for once the business sets the price */
  isEstimate: boolean
}

export type CardOwed = { purpose: 'hold' | 'later'; cents: number }

/**
 * What Stripe can charge in USD (https://docs.stripe.com/currencies, "Minimum and maximum charge
 * amounts": at least $0.50; $999,999.99 is the conservative upper limit). The one rule for whether
 * an amount can be paid by card at all: the booking and order flows (depositOptions) and
 * everything after (cardPayable) use it, so card is never offered for an amount Stripe refuses.
 */
export const CARD_MIN_CENTS = 50
export const CARD_MAX_CENTS = 99_999_999

export function cardChargeable(cents: number): boolean {
  return Number.isInteger(cents) && cents >= CARD_MIN_CENTS && cents <= CARD_MAX_CENTS
}

/** What the booking owes by card, whether or not the business takes cards now: only through cardPayable */
function owedByCard(booking: OwedInput, now: Date): CardOwed | null {
  const p = booking.payment
  const cents = (p?.depositCents ?? 0) - (p?.paidCents ?? 0)
  if (!p || cents <= 0 || p.depositStatus !== 'awaiting') return null
  // Too little (or too much) for a card charge: the business collects it another way
  if (!cardChargeable(cents)) return null
  if (booking.status === 'awaiting_payment') return { purpose: 'hold', cents }
  if (booking.isEstimate) return null
  if (PAY_LATER_STATUSES.includes(booking.status) && (!booking.endsAt || new Date(booking.endsAt) > now)) return { purpose: 'later', cents }
  return null
}

/**
 * What the booking can pay by card right now: the one card rule. `takingCards` is whether the
 * business takes card deposits now, and comes only from cardDepositsAvailable (its switch, plan
 * and Stripe account). A booking held for its card deposit finishes paying whatever the switch
 * says now (card was offered when it was placed; the account must still charge, which is checked
 * where the session starts). A deposit owed later is offered by card only while the business
 * takes cards.
 */
export function cardPayable(booking: OwedInput, takingCards: boolean, now = new Date()): CardOwed | null {
  const owed = owedByCard(booking, now)
  return owed && (owed.purpose === 'hold' || takingCards) ? owed : null
}

/**
 * Whether an open Checkout session may still be paid: the booking can still pay exactly its amount
 * by card (cardPayable) and, for a hold, the hold hasn't ended. The one rule for every open
 * session (the tick, starting a payment, after any change to the booking or the business's
 * settings): a session it rejects is expired at Stripe, so it can't take money the booking would
 * have to refund, or a card payment the business stopped taking.
 */
export function sessionPayable(booking: OwedInput & { holdExpiresAt: string | null }, sessionCents: number | null, takingCards: boolean, now = new Date()): boolean {
  const owed = cardPayable(booking, takingCards, now)
  if (!owed || owed.cents !== sessionCents) return false
  return owed.purpose !== 'hold' || (booking.holdExpiresAt !== null && new Date(booking.holdExpiresAt) > now)
}
