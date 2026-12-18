import 'server-only'
import type { BusinessContext } from '@/lib/auth/access'
import { stripeErrorSummary } from '@/lib/payments/stripe'
import { getStripe } from '@/lib/payments/stripe'
import { getPlatformSettings } from '@/lib/platform/settings'
import { createAdminClient } from '@/lib/supabase/admin'
import type { Plan } from '@/lib/entitlements'
import { loadBillingContext, loadCustomerId } from './data'
import { billingBanner } from './lock'
import { effectiveLockoutDays } from './lapse'
import { offerCharges } from './offer'
import { isFixedPlan } from './plans'
import { canSubscribe, type BillingState } from './state'
import { lapseCause } from './current'
import { subscriptionDate, type LapseReason, type SubscriptionDate } from './statuses'
import { fixedPrices } from './stripe'

/** What Settings → Plan shows, everything as plain data (it crosses to a client component). */
export interface PlanPageData {
  state: BillingState
  /** The offer the owner can take now (canSubscribe), with the amounts that will be charged (null: none, one that can't be taken now, or a fixed plan whose price can't be read) */
  offer: { plan: Plan; monthlyCents: number; setupCents: number | null } | null
  subscription: {
    status: string
    plan: Plan | null
    monthlyCents: number | null
    /** The one date its status makes meaningful (subscriptionDate) */
    date: SubscriptionDate
  } | null
  /** The lockout countdown, and why it runs (worded by reason), or the lock */
  banner: { kind: 'ok' } | { kind: 'warning'; lockAt: string; daysLeft: number; reason: LapseReason } | { kind: 'locked'; since: string }
  canSubscribe: boolean
  canManage: boolean
  /** False when this deployment can't take subscriptions (no Stripe, or its mode isn't the billing mode) */
  billingAvailable: boolean
}

export async function loadPlanPage(ctx: Pick<BusinessContext, 'business' | 'db'>, now = new Date()): Promise<PlanPageData> {
  const { business, db } = ctx
  const handle = getStripe()
  const settings = await getPlatformSettings()
  const billingAvailable = handle !== null && settings.billingLivemode === handle.config.livemode
  const livemode = handle?.config.livemode ?? settings.billingLivemode

  const [{ offer, subscriptions, context }, customerId] = await Promise.all([
    loadBillingContext(db, business, livemode),
    handle ? loadCustomerId(createAdminClient(), business.id, livemode) : Promise.resolve(null),
  ])
  const current = subscriptions[0] ?? null

  // The offer is shown while it can be taken (canSubscribe), whatever subscription came before it:
  // an ended or abandoned one is listed too, never in its place
  const subscribable = canSubscribe(context)
  let charged: PlanPageData['offer'] = null
  if (offer && subscribable) {
    let fixed: { monthlyCents: number; setupCents: number | null } | null = null
    if (isFixedPlan(offer.plan) && handle) {
      const prices = await fixedPrices(handle, offer.plan).catch((error) => {
        console.error('[billing] prices', stripeErrorSummary(error))
        return null
      })
      fixed = prices ? { monthlyCents: prices.monthly.cents, setupCents: prices.setup?.cents ?? null } : null
    }
    const charges = offerCharges(offer, fixed)
    charged = charges ? { plan: offer.plan, monthlyCents: charges.monthlyCents, setupCents: charges.setupCents } : null
  }

  const banner = billingBanner(
    { state: business.billing.state, lapseAt: business.billing.lapseAt, lockedAt: business.billing.lockedAt },
    effectiveLockoutDays(business.billing, settings.lockoutDays),
    now,
  )
  return {
    state: business.billing.state,
    offer: charged,
    subscription: current
      ? { status: current.status, plan: current.plan, monthlyCents: current.monthlyCents, date: subscriptionDate(current) }
      : null,
    banner:
      banner.kind === 'warning'
        ? { kind: 'warning', lockAt: banner.lockAt.toISOString(), daysLeft: banner.daysLeft, reason: lapseCause(business.billing.lapseAt, subscriptions)?.reason ?? 'ended' }
        : banner.kind === 'locked'
          ? { kind: 'locked', since: banner.since.toISOString() }
          : { kind: 'ok' },
    canSubscribe: billingAvailable && charged !== null,
    canManage: billingAvailable && customerId !== null,
    billingAvailable,
  }
}
