/**
 * The seam where card deposits plug in. Phase 5 (Stripe Connect) makes `cardDepositsAvailable`
 * true for a connected business and adds `startCardDeposit` (a Checkout session for the held
 * booking, status awaiting_payment, released by expire_stale_holds). Until then every deposit is
 * collected by the business's manual methods (Zelle, Venmo, Cash App, cash), or "later".
 */
import type { Business } from '@/lib/businesses/model'

export function cardDepositsAvailable(business: Pick<Business, 'bookingSettings'>): boolean {
  void business
  return false
}
