import 'server-only'
import { createAdminClient } from '@/lib/supabase/admin'
import { maybeOne } from '@/lib/supabase/read'
import { loadBusiness } from '@/lib/businesses/load'
import { billingBanner } from './lock'
import { effectiveLockoutDays } from './lapse'
import { getPlatformSettingsNow, type PlatformSettings } from '@/lib/platform/settings'
import { extraBillingSubscriptions } from './current'
import { loadBillingContext, type StoredOffer, type StoredSubscription } from './data'
import { operatorMovesFor, type BillingState, type MoveVerdict, type OperatorBillingMove } from './state'

/** Everything the operator's billing page for one business shows, as plain data (it crosses to a client component). */
export interface BillingPanelData {
  slug: string
  name: string
  plan: string
  state: BillingState
  lapseAt: string | null
  lockedAt: string | null
  /** What the business's own days are (null: the platform's) and what is in force */
  lockoutDays: number | null
  lockoutDaysInForce: number
  lockTakesSiteDown: boolean | null
  depositFeeBps: number
  banner: 'ok' | 'warning' | 'locked'
  offer: StoredOffer | null
  subscriptions: StoredSubscription[]
  /** Subscriptions beyond the one on file: the operator cancels or refunds them in Stripe */
  extraIds: string[]
  customerId: string | null
  platform: PlatformSettings
  livemode: boolean
  /** What each move of the table allows now: the buttons are enabled from it, as the action decides */
  moves: Record<OperatorBillingMove, MoveVerdict>
}

export async function loadBillingPanel(slug: string, now = new Date()): Promise<BillingPanelData | null> {
  const db = createAdminClient()
  const row = await maybeOne(db.from('businesses').select('id').eq('slug', slug).maybeSingle(), 'business of billing panel')
  if (!row) return null
  const business = await loadBusiness(row.id)
  if (!business) return null
  const platform = await getPlatformSettingsNow()
  const livemode = platform.billingLivemode
  const [{ offer, subscriptions, context }, customer] = await Promise.all([
    loadBillingContext(db, business, livemode),
    maybeOne(db.from('billing_customers').select('stripe_customer_id').eq('business_id', business.id).eq('livemode', livemode).maybeSingle(), 'billing customer of panel'),
  ])
  const inForce = effectiveLockoutDays(business.billing, platform.lockoutDays)
  const banner = billingBanner({ state: business.billing.state, lapseAt: business.billing.lapseAt, lockedAt: business.billing.lockedAt }, inForce, now)
  return {
    slug: business.slug,
    name: business.name,
    plan: business.plan,
    state: business.billing.state,
    lapseAt: business.billing.lapseAt,
    lockedAt: business.billing.lockedAt,
    lockoutDays: business.billing.lockoutDays,
    lockoutDaysInForce: inForce,
    lockTakesSiteDown: business.billing.lockTakesSiteDown,
    depositFeeBps: business.depositFeeBps,
    banner: banner.kind,
    offer,
    subscriptions,
    extraIds: extraBillingSubscriptions(subscriptions).map((s) => s.id),
    customerId: customer?.stripe_customer_id ?? null,
    platform,
    livemode,
    moves: operatorMovesFor(context),
  }
}

/** Where the operator sees a subscription in Stripe's dashboard */
export function stripeSubscriptionUrl(id: string, livemode: boolean): string {
  return `https://dashboard.stripe.com/${livemode ? '' : 'test/'}subscriptions/${id}`
}
