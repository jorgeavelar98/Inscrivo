import type { BookingStatus, PaymentSnapshot } from '@/lib/booking/status'

/**
 * What a booking can pay by card (pure, tested): a held booking's deposit, or a deposit paid later
 * on a booking already placed, each while the business accepts that purpose (CardAcceptance).
 * cardPayable is the one rule, for the manage page, the pay page, emails, starting a payment and
 * every open session, so the Pay button, the email's link and the charge always agree.
 * record_card_payment enforces the same rules when the money arrives.
 */

/** A booking held for its card deposit: the payment places it (record_card_payment brings an expired hold back too) */
export const HOLD_STATUSES: readonly BookingStatus[] = ['awaiting_payment', 'expired']
/** A placed booking whose deposit can still be paid by card (its pay-later session stays open) */
export const PAY_LATER_STATUSES: readonly BookingStatus[] = ['pending', 'confirmed', 'ready']

/**
 * What a payment applied to a booking was for, from the status it found the booking in
 * (record_card_payment's `from`): a hold it placed, or a deposit paid later on a placed booking.
 */
export function paymentPurpose(from: string): CardPurpose {
  return (HOLD_STATUSES as readonly string[]).includes(from) ? 'hold' : 'later'
}

export interface OwedInput {
  status: BookingStatus
  payment: PaymentSnapshot | null
  endsAt: string | null
  /** The price isn't final yet: an estimate's deposit is asked for once the business sets the price */
  isEstimate: boolean
}

export const CARD_PURPOSES = ['hold', 'later'] as const
export type CardPurpose = (typeof CARD_PURPOSES)[number]
export type CardOwed = { purpose: CardPurpose; cents: number }

/**
 * Whether the business accepts card money now, per purpose (cardTerms in deposit.ts: its Stripe
 * account, its lock and plan through the customer capabilities, and for `later` its own card
 * switch). A record over every purpose, so a new one (a balance, a tip) can't be added
 * without saying when it is accepted.
 */
export type CardAcceptance = Record<CardPurpose, boolean>
export const NO_CARDS: CardAcceptance = { hold: false, later: false }
/** What a booking would owe by card if the business took every purpose: to ask why it doesn't */
export const ALL_CARDS: CardAcceptance = { hold: true, later: true }

/**
 * Whether a new booking or order may be offered card: whatever its deposit then becomes (a hold,
 * or a deposit asked for after the quote) has to be accepted.
 */
export function cardOffered(acceptance: CardAcceptance): boolean {
  return acceptance.hold && acceptance.later
}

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
 * What the booking can pay by card right now: the one card rule. `acceptance` comes only from
 * cardTerms (deposit.ts). A booking held for its card deposit finishes paying whatever the
 * owner's switch says now (card was offered when it was placed), but not once the business can't
 * take card money at all (locked, suspended, a plan without deposits, an account that can't
 * charge). A deposit owed later is offered by card only while the switch is on too.
 */
export function cardPayable(booking: OwedInput, acceptance: CardAcceptance, now = new Date()): CardOwed | null {
  const owed = owedByCard(booking, now)
  return owed && acceptance[owed.purpose] ? owed : null
}

/**
 * Where a booking's payment goes for its customer now, the one rule behind every link to the pay
 * page (the manage page, /account and its redirect) and the pay page itself, so a link never leads
 * where the page has nothing to show:
 * - `pay`: what can be paid by card now (cardPayable);
 * - `held`: a booking held for its card deposit that the business can't take card money for now
 *   (locked, no account): the pay page says why and lets the customer give the time back;
 * - null: nothing to pay by card.
 */
export type PayStep = { kind: 'pay'; owed: CardOwed } | { kind: 'held'; owed: CardOwed } | null

export function payStep(booking: OwedInput, acceptance: CardAcceptance, now = new Date()): PayStep {
  const owed = cardPayable(booking, acceptance, now)
  if (owed) return { kind: 'pay', owed }
  const held = owedByCard(booking, now)
  return held?.purpose === 'hold' ? { kind: 'held', owed: held } : null
}

/**
 * Whether an open Checkout session may still be paid: the booking can still pay exactly its amount
 * by card (cardPayable) and, for a hold, the hold hasn't ended. The one rule for every open
 * session (the tick, starting a payment, after any change to the booking or the business's
 * settings): a session it rejects is expired at Stripe, so it can't take money the booking would
 * have to refund, or a card payment the business stopped taking.
 */
export function sessionPayable(booking: OwedInput & { holdExpiresAt: string | null }, sessionCents: number | null, acceptance: CardAcceptance, now = new Date()): boolean {
  const owed = cardPayable(booking, acceptance, now)
  if (!owed || owed.cents !== sessionCents) return false
  return owed.purpose !== 'hold' || (booking.holdExpiresAt !== null && new Date(booking.holdExpiresAt) > now)
}
