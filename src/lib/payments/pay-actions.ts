'use server'

import { z } from 'zod'
import { ActionError, parseInput, runAction } from '@/lib/actions'
import { getLocale } from '@/lib/i18n/server'
import { loadCustomerBusiness } from '@/lib/booking/public'
import { bookingIdForToken } from '@/lib/booking/links'
import { cancelHeldBooking, startDepositCheckout } from './checkout'

/**
 * The customer's buttons on /booking/<token>/pay (tenant host, no member session): the manage
 * token is the only key, and everything else is read from the database.
 */

const input = z.object({ businessId: z.string().uuid(), token: z.string().min(1).max(64) })

async function resolve(raw: unknown) {
  const { businessId, token } = parseInput(input, raw)
  // The booking exists: whether a card may still pay it is the card rule's to answer
  // (startDepositCheckout, from cardAcceptance: the business's lock and plan, read fresh), and
  // letting a hold go takes no money
  const business = await loadCustomerBusiness(businessId)
  if (!business) throw new ActionError('not_found')
  const bookingId = await bookingIdForToken(business.id, token)
  if (!bookingId) throw new ActionError('not_found')
  return { business, bookingId, token }
}

/** Stripe Checkout for what the booking owes by card; `url: null` when it turned out paid already. */
export async function payDepositByCard(raw: unknown) {
  return runAction<{ url: string | null }>(async () => {
    const { business, bookingId, token } = await resolve(raw)
    const started = await startDepositCheckout({ business, bookingId, manageToken: token, locale: await getLocale() })
    return { url: 'url' in started ? started.url : null }
  })
}

/** Gives up a booking held for payment: the time is free again and nothing is charged. */
export async function releaseHeldBooking(raw: unknown) {
  return runAction<{ outcome: 'canceled' | 'paid' }>(async () => {
    const { business, bookingId, token } = await resolve(raw)
    const outcome = await cancelHeldBooking({ business, bookingId, manageToken: token })
    return { outcome }
  })
}
