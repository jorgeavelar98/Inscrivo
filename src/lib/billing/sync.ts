import 'server-only'
import type Stripe from 'stripe'
import type { Json } from '@/lib/db/types'
import { createAdminClient } from '@/lib/supabase/admin'
import { maybeOne } from '@/lib/supabase/read'
import type { StripeHandle } from '@/lib/payments/stripe'
import type { OnFailure } from '@/lib/follow-up'
import { announceBilling } from './notify'
import { idOf, subscriptionRecord } from './record'
import { isMissing } from './stripe'

/**
 * Brings one subscription into the database as Stripe reports it now (the billing events and the
 * tick's replay both end here, through processStripeEvent): read it, find its business, store it
 * (public.record_subscription), which decides what it means for the business. A late, repeated or
 * replayed event can only store the latest state, and a second subscription never replaces the
 * one on file (the operator is told).
 */
export type SubscriptionOutcome =
  | 'subscription_synced'
  | 'subscription_stale'
  | 'subscription_not_ours'
  | 'subscription_gone'
  | 'subscription_other_mode'

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

/** What public.record_subscription answers about the write itself (what to say is read from state) */
interface RecordResult {
  outcome: 'applied' | 'stale' | 'unknown_business'
  current: string
  extras: string[]
}

/**
 * Storing the subscription always throws on failure (it is the sync itself); `onFailure` says what
 * failing to announce it afterwards does: 'throw' for a Stripe event and the tick, which are
 * retried, 'log' for an operator's action, whose change is already made.
 */
export async function syncSubscription(handle: StripeHandle, subscriptionId: string, opts: { onFailure: OnFailure }): Promise<SubscriptionOutcome> {
  // Before the read: of two reads that race, the later start wins in the database
  const fetchedAt = new Date()
  let sub: Stripe.Subscription
  try {
    sub = await handle.stripe.subscriptions.retrieve(subscriptionId)
  } catch (error) {
    if (isMissing(error)) return 'subscription_gone'
    throw error
  }
  if (sub.livemode !== handle.config.livemode) return 'subscription_other_mode'

  const businessId = await businessOf(sub)
  if (!businessId) return 'subscription_not_ours'

  const { data, error } = await createAdminClient().rpc('record_subscription', { p: subscriptionRecord(sub, businessId, fetchedAt) as unknown as Json })
  if (error) throw new Error(`record subscription: ${error.message}`)
  const result = data as unknown as RecordResult
  if (result.outcome === 'unknown_business') return 'subscription_not_ours'
  if (result.outcome === 'stale') return 'subscription_stale'
  // Caches and emails, decided from the business as it is now (announce.ts), not from what this
  // event saw change: a failure fails the event, which is retried, and the row the triggers marked
  // means the tick says it even if the event gives up.
  await announceBilling(businessId, { livemode: handle.config.livemode, onFailure: opts.onFailure })
  return 'subscription_synced'
}

/**
 * The business a subscription belongs to: the one its customer was made for, else (a subscription
 * made by hand in the Stripe dashboard for a customer we don't know) the business in its
 * metadata, which then claims that customer, only if it has none. Anything else isn't ours.
 */
async function businessOf(sub: Stripe.Subscription): Promise<string | null> {
  const db = createAdminClient()
  const customerId = idOf(sub.customer)
  if (!customerId) return null
  const meta = sub.metadata?.business_id
  const claimed = meta && UUID.test(meta) ? meta : null

  const mapped = await maybeOne(db.from('billing_customers').select('business_id, livemode').eq('stripe_customer_id', customerId).maybeSingle(), 'billing customer of subscription')
  if (mapped) {
    if (claimed && claimed !== mapped.business_id) {
      console.error(`[billing] subscription ${sub.id}: its metadata names another business than its customer's`)
      return null
    }
    return mapped.business_id
  }
  if (!claimed) {
    console.warn(`[billing] subscription ${sub.id} belongs to no business of ours`)
    return null
  }
  const business = await maybeOne(db.from('businesses').select('id').eq('id', claimed).maybeSingle(), 'business of subscription')
  if (!business) return null
  const other = await maybeOne(db.from('billing_customers').select('stripe_customer_id').eq('business_id', claimed).eq('livemode', sub.livemode).maybeSingle(), 'customer of business')
  if (other && other.stripe_customer_id !== customerId) {
    console.error(`[billing] subscription ${sub.id}: business already has another Stripe customer`)
    return null
  }
  const { error } = await db.from('billing_customers').upsert({ business_id: claimed, livemode: sub.livemode, stripe_customer_id: customerId }, { onConflict: 'business_id,livemode', ignoreDuplicates: true })
  if (error) throw new Error(`claim billing customer: ${error.message}`)
  return claimed
}
