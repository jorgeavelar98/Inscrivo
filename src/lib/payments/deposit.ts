import 'server-only'
/**
 * Whether a business accepts card money right now, and if not why, per purpose (owed.ts):
 * - `hold`: finishing the card deposit a booking is held for. Needs what card money always needs —
 *   Stripe configured in this deployment, the business's own account (in this deployment's mode)
 *   able to charge, and the customer capability `payHold` (src/lib/booking/customer-access.ts: not
 *   suspended, not locked, a plan with deposits). The owner's card switch doesn't matter: card was
 *   offered when the booking was placed.
 * - `later`: a deposit asked for after booking. The same, through `payLater`, and the owner's card
 *   switch on.
 * One rule (cardTerms, pure: the refusal per purpose, as the error code a customer is shown; null
 * where it is accepted). Read two ways: public pages read the account's state cached per business
 * (cardTermsCached; settings saves and Stripe account changes expire the cache), and money paths
 * read the business and its account fresh (cardTermsNow), so a payment never starts, or stays
 * open, on a stale copy. What a booking can then pay by card is cardPayable, on `acceptanceOf`.
 */
import type { ErrorCode } from '@/lib/actions'
import type { Business } from '@/lib/businesses/model'
import { loadBusiness } from '@/lib/businesses/load'
import { CUSTOMER_ACCESS_ERRORS, customerAccess, type CustomerAccessBusiness, type CustomerCapability } from '@/lib/booking/customer-access'
import { cachedRead, tags } from '@/lib/cache'
import { createAdminClient } from '@/lib/supabase/admin'
import { canChargeCards, getStripeAccount } from './accounts'
import { CARD_PURPOSES, type CardAcceptance, type CardPurpose } from './owed'
import { stripeMode } from './stripe'

type DepositBusiness = Pick<Business, 'id' | 'bookingSettings'> & CustomerAccessBusiness

/** Per purpose: null when the business accepts it by card now, else the error a customer is shown */
export type CardTerms = Record<CardPurpose, ErrorCode | null>

/** The customer capability behind each purpose: one entry per purpose, so a new one must name its own */
const PURPOSE_CAPABILITY: Record<CardPurpose, CustomerCapability> = { hold: 'payHold', later: 'payLater' }

const every = (code: ErrorCode | null): CardTerms => ({ hold: code, later: code })

/**
 * The rule itself (pure), each refusal as the code a customer is shown: the business's own first
 * (`paused`, `not_offered`, `not_found` for a suspended one); then its account
 * (`payments_unavailable`: try again later); then, for a deposit owed later, the owner's switch
 * (`not_available`: nothing to pay by card here, so the page reloads to say how to pay instead).
 */
export function cardTerms(business: DepositBusiness, accountCharges: boolean): CardTerms {
  const refusal = (purpose: CardPurpose): ErrorCode | null => {
    const refused = customerAccess(business, PURPOSE_CAPABILITY[purpose])
    if (refused) return CUSTOMER_ACCESS_ERRORS[refused]
    if (!accountCharges) return 'payments_unavailable'
    if (purpose === 'later' && !business.bookingSettings.payments.card) return 'not_available'
    return null
  }
  return { hold: refusal('hold'), later: refusal('later') }
}

/** What cardPayable takes: accepted wherever nothing refuses */
export function acceptanceOf(terms: CardTerms): CardAcceptance {
  return Object.fromEntries(CARD_PURPOSES.map((p) => [p, terms[p] === null])) as CardAcceptance
}

/** Whether the business's side already refuses every purpose, so the account needn't be read */
const refusesAll = (business: DepositBusiness) => CARD_PURPOSES.every((p) => cardTerms(business, true)[p] !== null)

/** For pages and emails: the account's state read through the per-business cache */
export async function cardTermsCached(business: DepositBusiness): Promise<CardTerms> {
  const livemode = stripeMode()
  if (livemode === null) return every('payments_unavailable')
  if (refusesAll(business)) return cardTerms(business, true)
  const charges = await cachedRead(
    async () => canChargeCards(await getStripeAccount(createAdminClient(), business.id, livemode)),
    ['card-account', business.id, livemode ? 'live' : 'test'],
    // Webhooks, settings saves and the Payments page expire it on every change; the time limit is a backstop
    { tags: [tags.business(business.id)], revalidate: 300 },
  )()
  return cardTerms(business, charges)
}

export async function cardAcceptanceCached(business: DepositBusiness): Promise<CardAcceptance> {
  return acceptanceOf(await cardTermsCached(business))
}

/**
 * For money paths (starting a payment, every open session): the business's settings, lock and
 * plan, and its account, read fresh, in the mode of the Stripe handle in use. A business that is
 * gone takes nothing.
 */
export async function cardTermsNow(businessId: string, livemode: boolean): Promise<CardTerms> {
  const business = await loadBusiness(businessId)
  if (!business) return every('not_found')
  if (refusesAll(business)) return cardTerms(business, true)
  return cardTerms(business, canChargeCards(await getStripeAccount(createAdminClient(), businessId, livemode)))
}
