import { ActionError } from '@/lib/actions'
import type { BookingPlan, DepositChoice, DepositCollection } from '@/lib/booking/plan'
import type { BookingStatus } from '@/lib/booking/status'
import { cardHold } from './hold'

/** When a card hold ends, for create_booking; null for anything not held for payment. */
export function holdUntil(status: BookingStatus, holdMinutes: number, now: Date): string | null {
  return status === 'awaiting_payment' ? cardHold(holdMinutes, now).holdExpiresAt.toISOString() : null
}

/**
 * The booking and order submits send the deposit collection their page showed (`shown`), and the
 * customer is booked only that way. When the server's plan now collects it differently (cards
 * turned off or on since the page loaded, a deposit added, nothing left to pay with now, a forged
 * request), the submit is refused with `payment_changed`, never booked another way: a customer
 * told "the business collects it later" is never sent to Stripe, and one who picked card is never
 * booked as "collected later". The flows then reload their options and send the customer back to
 * the deposit step (everything else entered stays). Only a booking with nothing to pay goes ahead
 * whatever was shown.
 */
export function refuseChangedCollection(deposit: BookingPlan['deposit'], shown: DepositCollection): void {
  if (deposit.collection !== 'none' && deposit.collection !== shown) throw new ActionError('payment_changed')
}

/** The customer's pick to plan with: the collection their page showed, when it is one they could pick */
export function pickShown(shown: DepositCollection): DepositChoice | null {
  return shown === 'card' || shown === 'manual' ? shown : null
}
