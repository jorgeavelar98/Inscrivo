import 'server-only'
import { ActionError } from '@/lib/actions'
import type { Business } from '@/lib/businesses/model'
import { getLocale } from '@/lib/i18n/server'
import { releaseHold, startDepositCheckout } from './checkout'
export { holdUntil, pickShown, refuseChangedCollection } from './choice'

/**
 * The card-deposit steps both submit actions share (/book and /order): the hold's expiry, the
 * customer's pick between card and manual, and sending a held booking to Stripe Checkout.
 */

/**
 * The Checkout URL for a booking just held for its card deposit. If Stripe can't start one, the
 * hold is released at once (the time is free again) and the customer is told to try again.
 */
export async function checkoutForHold(opts: { business: Pick<Business, 'id' | 'slug'>; bookingId: string; manageToken: string }): Promise<string> {
  try {
    const started = await startDepositCheckout({ ...opts, locale: await getLocale() })
    if ('url' in started) return started.url
  } catch (error) {
    if (!(error instanceof ActionError)) console.error('[checkout] start for hold failed:', error instanceof Error ? error.message : error)
    await releaseHold(opts.business, opts.bookingId)
    throw error instanceof ActionError ? error : new ActionError('payments_unavailable')
  }
  // A brand-new hold can't already be paid
  await releaseHold(opts.business, opts.bookingId)
  throw new ActionError('payments_unavailable')
}
