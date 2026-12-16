import { ActionError } from '@/lib/actions'
import type { BookingPlan, DepositChoice } from '@/lib/booking/plan'
import type { BookingStatus } from '@/lib/booking/status'
import { cardHold } from './hold'

/** When a card hold ends, for create_booking; null for anything not held for payment. */
export function holdUntil(status: BookingStatus, holdMinutes: number, now: Date): string | null {
  return status === 'awaiting_payment' ? cardHold(holdMinutes, now).holdExpiresAt.toISOString() : null
}

/**
 * The customer is never booked with a way to pay other than the one their page showed: a choice
 * the plan doesn't collect now (card turned off or Stripe unavailable since the page loaded,
 * nothing left to pay with now, a forged request) is refused with `payment_changed`, rather than
 * silently booked as "the business collects it later". The booking and order flows then reload
 * their options and ask the customer to check them (they keep everything else entered). Only a
 * booking with no deposit at all ignores the choice: there is nothing to pay.
 */
export function refuseUnofferedChoice(deposit: BookingPlan['deposit'], choice: DepositChoice | null): void {
  if (choice && deposit.collection !== 'none' && deposit.collection !== choice) throw new ActionError('payment_changed')
}
