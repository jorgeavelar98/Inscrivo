import 'server-only'
import type { Tables } from '@/lib/db/types'
import type { Db } from '@/lib/supabase/types'
import { maybeOne } from '@/lib/supabase/read'
import type { Plan } from '@/lib/entitlements'
import { isPlan } from '@/lib/entitlements'
import { lapseCause, rankSubscriptions } from './current'
import type { LapseReason } from './statuses'
import type { BillingContext, BillingState } from './state'
import type { Offer } from './offer'

/**
 * What the billing tables say about one business, read with `db` (the member's own client: RLS
 * lets only the business's owners and admins read these tables; operators use the admin client).
 */
export interface StoredOffer extends Offer {
  id: string
  version: number
}

export interface StoredSubscription {
  /** Stripe's id */
  id: string
  status: string
  plan: Plan | null
  monthlyCents: number | null
  currency: string
  createdAt: string
  currentPeriodEnd: string | null
  cancelAt: string | null
  endedAt: string | null
  customerId: string
  lapseSince: string | null
  /** The invoice a failed payment is about, so an email can be keyed on it from the row (announce.ts) */
  latestInvoiceId: string | null
  /** The offer version it was bought at; a mismatch with the current offer is the operator's to see */
  offerVersion: number | null
}

const OFFER_COLUMNS = 'id, plan, monthly_cents, setup_cents, version'
const SUBSCRIPTION_COLUMNS = 'stripe_subscription_id, status, plan, monthly_cents, currency, stripe_created_at, current_period_end, cancel_at, ended_at, stripe_customer_id, lapse_since, latest_invoice_id, offer_version'

function toOffer(row: Pick<Tables<'billing_offers'>, 'id' | 'plan' | 'monthly_cents' | 'setup_cents' | 'version'>): StoredOffer | null {
  return isPlan(row.plan) ? { id: row.id, version: row.version, plan: row.plan, monthlyCents: row.monthly_cents, setupCents: row.setup_cents } : null
}

export async function loadOffer(db: Db, businessId: string): Promise<StoredOffer | null> {
  const row = await maybeOne(db.from('billing_offers').select(OFFER_COLUMNS).eq('business_id', businessId).maybeSingle(), 'billing offer')
  return row ? toOffer(row) : null
}

/** Every subscription of the business in one Stripe mode, current first. */
/**
 * Why the business's lockout countdown runs (lapseCause), read with `db`, or null when none runs.
 * Reading the subscriptions needs a business admin (or the operator), so only call it for one.
 */
export async function loadLapseReason(db: Db, business: { id: string; billing: { lapseAt: string | null } }, livemode: boolean): Promise<LapseReason | null> {
  if (!business.billing.lapseAt) return null
  return lapseCause(business.billing.lapseAt, await loadSubscriptions(db, business.id, livemode))?.reason ?? null
}

export async function loadSubscriptions(db: Db, businessId: string, livemode: boolean): Promise<StoredSubscription[]> {
  const { data, error } = await db.from('billing_subscriptions').select(SUBSCRIPTION_COLUMNS).eq('business_id', businessId).eq('livemode', livemode)
  if (error) throw new Error(`billing subscriptions: ${error.message}`)
  const rows = (data ?? []).map((r) => ({
    id: r.stripe_subscription_id,
    status: r.status,
    plan: isPlan(r.plan) ? r.plan : null,
    monthlyCents: r.monthly_cents,
    currency: r.currency,
    createdAt: r.stripe_created_at,
    currentPeriodEnd: r.current_period_end,
    cancelAt: r.cancel_at,
    endedAt: r.ended_at,
    customerId: r.stripe_customer_id,
    lapseSince: r.lapse_since,
    latestInvoiceId: r.latest_invoice_id,
    offerVersion: r.offer_version,
  }))
  return rankSubscriptions(rows)
}

/** The Stripe customer made for the business in this mode, if any (service role only table). */
export async function loadCustomerId(db: Db, businessId: string, livemode: boolean): Promise<string | null> {
  const row = await maybeOne(db.from('billing_customers').select('stripe_customer_id').eq('business_id', businessId).eq('livemode', livemode).maybeSingle(), 'billing customer')
  return row?.stripe_customer_id ?? null
}

/** A business's billing as every rule about it needs it: its offer, its subscriptions (current first), and the context canSubscribe and the operator's moves are decided from */
export interface LoadedBilling {
  offer: StoredOffer | null
  subscriptions: StoredSubscription[]
  context: BillingContext
}

/**
 * The one read behind "can this business subscribe?" and "what may the operator do?": the owner's
 * Subscribe and Plan page, the operator's actions and panel, and the emails all load it here and
 * decide with `canSubscribe` / `operatorMovesFor` (state.ts), so none can answer differently.
 */
export async function loadBillingContext(db: Db, business: { id: string; billing: { state: BillingState } }, livemode: boolean): Promise<LoadedBilling> {
  const [offer, subscriptions] = await Promise.all([loadOffer(db, business.id), loadSubscriptions(db, business.id, livemode)])
  return { offer, subscriptions, context: { state: business.billing.state, hasOffer: offer !== null, current: subscriptions[0] ?? null } }
}
