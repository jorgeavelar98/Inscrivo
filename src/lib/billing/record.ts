import type Stripe from 'stripe'
import { planFromStripe } from './plans'
import { lapseSince } from './lapse'

/**
 * What public.record_subscription stores, from a Stripe subscription read now (pure, tested).
 * Everything comes from Stripe's subscription itself: the status, the price, the period, the
 * dates. Only the plan and the offer come from what we put on the subscription's metadata when
 * the checkout was made (a fixed plan is also known by its price's lookup key).
 */
export interface SubscriptionRecord {
  business_id: string
  livemode: boolean
  customer_id: string
  subscription_id: string
  price_id: string | null
  plan: string | null
  monthly_cents: number | null
  currency: string
  status: string
  created_at: string
  current_period_end: string | null
  cancel_at: string | null
  ended_at: string | null
  lapse_since: string | null
  offer_id: string | null
  /** The offer version the checkout was made at, so an offer that moved since is visible */
  offer_version: number | null
  /** Which invoice the subscription's payment state is about, so an email can be keyed on it later */
  latest_invoice_id: string | null
  synced_at: string
}

const iso = (seconds: number | null | undefined): string | null => (seconds ? new Date(seconds * 1000).toISOString() : null)

export function idOf(ref: string | { id: string } | null | undefined): string | null {
  if (!ref) return null
  return typeof ref === 'string' ? ref : ref.id
}

function version(raw: string | undefined): number | null {
  const n = Number(raw)
  return raw && Number.isInteger(n) && n > 0 ? n : null
}

export function subscriptionRecord(sub: Stripe.Subscription, businessId: string, fetchedAt: Date): SubscriptionRecord {
  const item = sub.items.data[0]
  const endedAt = iso(sub.ended_at)
  const since = lapseSince({ status: sub.status, endedAt: endedAt ? new Date(endedAt) : null }, fetchedAt)
  return {
    business_id: businessId,
    livemode: sub.livemode,
    customer_id: idOf(sub.customer) ?? '',
    subscription_id: sub.id,
    price_id: item?.price.id ?? null,
    plan: planFromStripe({ metadataPlan: sub.metadata?.plan, lookupKey: item?.price.lookup_key }),
    monthly_cents: item?.price.unit_amount ?? null,
    currency: sub.currency,
    status: sub.status,
    created_at: iso(sub.created) as string,
    current_period_end: iso(item?.current_period_end),
    // cancel_at covers both "at period end" and a cancellation set for a date
    cancel_at: iso(sub.cancel_at),
    ended_at: endedAt,
    lapse_since: since ? since.toISOString() : null,
    offer_id: sub.metadata?.offer_id || null,
    offer_version: version(sub.metadata?.offer_version),
    latest_invoice_id: idOf(sub.latest_invoice),
    synced_at: fetchedAt.toISOString(),
  }
}
