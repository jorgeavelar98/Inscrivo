import 'server-only'
/**
 * Whether a business takes deposits by card right now: card deposits turned on in its booking
 * rules, the deposits entitlement, Stripe configured in this deployment, and its own Stripe
 * account (in this deployment's mode) able to charge cards. One rule (takesCardDeposits), read two
 * ways: public pages read it cached per business (cardDepositsAvailable; settings saves and Stripe
 * account changes expire the cache), and money paths read the business and its account fresh
 * (cardDepositsAvailableNow), so a payment never starts on a stale copy. What a booking can then
 * pay by card is cardPayable (owed.ts).
 */
import type { Business } from '@/lib/businesses/model'
import { loadBusiness } from '@/lib/businesses/load'
import { cachedRead, tags } from '@/lib/cache'
import { createAdminClient } from '@/lib/supabase/admin'
import { canChargeCards, getStripeAccount, type StripeAccountRow } from './accounts'
import { stripeMode } from './stripe'

type DepositBusiness = Pick<Business, 'id' | 'bookingSettings' | 'entitlements'>

/** The business's side of the rule: its card switch and plan */
function switchedOn(business: DepositBusiness): boolean {
  return business.bookingSettings.payments.card && business.entitlements.deposits
}

/** The rule itself (pure): the business's switch and plan, and its account able to charge cards */
export function takesCardDeposits(business: DepositBusiness, account: Pick<StripeAccountRow, 'chargesEnabled' | 'disconnectedAt'> | null): boolean {
  return switchedOn(business) && canChargeCards(account)
}

/** For pages and emails: the account's state read through the per-business cache */
export async function cardDepositsAvailable(business: DepositBusiness): Promise<boolean> {
  if (!switchedOn(business)) return false
  const livemode = stripeMode()
  if (livemode === null) return false
  return cachedRead(
    async () => takesCardDeposits(business, await getStripeAccount(createAdminClient(), business.id, livemode)),
    ['card-deposits', business.id, livemode ? 'live' : 'test'],
    // Webhooks, settings saves and the Payments page expire it on every change; the time limit is a backstop
    { tags: [tags.business(business.id)], revalidate: 300 },
  )()
}

/**
 * For money paths (starting a payment, every open session): the business's settings and account
 * read fresh, in the mode of the Stripe handle in use. A business that is gone or suspended takes
 * nothing.
 */
export async function cardDepositsAvailableNow(businessId: string, livemode: boolean): Promise<boolean> {
  const business = await loadBusiness(businessId)
  if (!business || business.status === 'suspended' || !switchedOn(business)) return false
  return takesCardDeposits(business, await getStripeAccount(createAdminClient(), businessId, livemode))
}
