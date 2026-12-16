import 'server-only'
import type Stripe from 'stripe'
import { createAdminClient } from '@/lib/supabase/admin'
import type { Db } from '@/lib/supabase/types'
import type { Business } from '@/lib/businesses/model'
import { appUrl } from '@/lib/brand'
import { accountStatus, type AccountStatus, type V2AccountLike } from './events'
import type { StripeHandle } from './stripe'

/**
 * Each business's own Stripe account (Accounts v2, full Stripe dashboard): the business owns it,
 * pays Stripe's fees and handles its disputes; the platform charges deposits on it (direct charges).
 * public.stripe_accounts keeps every account a business has connected, keyed by account id: at
 * most one active per mode, and the newest is the business's current one. Accounts it disconnected
 * stay, so their refunds and disputes still find the business. Written only here (and on
 * disconnect) with the service role; members read it through RLS.
 */

export interface StripeAccountRow {
  businessId: string
  accountId: string
  livemode: boolean
  chargesEnabled: boolean
  payoutsEnabled: boolean
  detailsSubmitted: boolean
  cardPaymentsStatus: string | null
  requirementsDue: string[]
  disconnectedAt: string | null
  syncedAt: string | null
}

const COLUMNS = 'business_id, account_id, livemode, charges_enabled, payouts_enabled, details_submitted, card_payments_status, requirements_due, disconnected_at, synced_at'

type Row = {
  business_id: string
  account_id: string
  livemode: boolean
  charges_enabled: boolean
  payouts_enabled: boolean
  details_submitted: boolean
  card_payments_status: string | null
  requirements_due: string[]
  disconnected_at: string | null
  synced_at: string | null
}

function toRow(r: Row): StripeAccountRow {
  return {
    businessId: r.business_id,
    accountId: r.account_id,
    livemode: r.livemode,
    chargesEnabled: r.charges_enabled,
    payoutsEnabled: r.payouts_enabled,
    detailsSubmitted: r.details_submitted,
    cardPaymentsStatus: r.card_payments_status,
    requirementsDue: r.requirements_due ?? [],
    disconnectedAt: r.disconnected_at,
    syncedAt: r.synced_at,
  }
}

/**
 * The business's current account in this deployment's mode (the newest, which may be
 * disconnected), or null. Never memoized: Next.js reuses an identical fetch within one render,
 * and pages read the account again right after syncing it.
 */
export async function getStripeAccount(db: Db, businessId: string, livemode: boolean): Promise<StripeAccountRow | null> {
  const { data, error } = await db
    .from('stripe_accounts')
    .select(COLUMNS)
    .eq('business_id', businessId)
    .eq('livemode', livemode)
    .order('created_at', { ascending: false })
    .limit(1)
    .abortSignal(new AbortController().signal)
    .maybeSingle()
  if (error) throw new Error(`read stripe account: ${error.message}`)
  return data ? toRow(data as Row) : null
}

export type CardSetup = 'ready' | 'setup' | 'unavailable'

/**
 * Where the business stands for card deposits in this deployment: `ready` (its account can charge
 * cards), `setup` (Stripe is configured; connect or finish onboarding in Payments) or
 * `unavailable` (no Stripe keys here).
 */
export async function cardSetup(db: Db, businessId: string, livemode: boolean | null): Promise<CardSetup> {
  if (livemode === null) return 'unavailable'
  return canChargeCards(await getStripeAccount(db, businessId, livemode)) ? 'ready' : 'setup'
}

/** Ready to take card deposits: connected, not disconnected, and Stripe lets it charge cards. */
export function canChargeCards(account: Pick<StripeAccountRow, 'chargesEnabled' | 'disconnectedAt'> | null): boolean {
  return Boolean(account && account.chargesEnabled && !account.disconnectedAt)
}

/** How long a not-yet-ready account's stored status is trusted before a page asks Stripe again */
const STALE_MS = 10 * 60_000

/** A connected account still being set up whose status wasn't checked lately (webhooks may lag). */
export function needsSync(account: Pick<StripeAccountRow, 'chargesEnabled' | 'disconnectedAt' | 'syncedAt'>, now = new Date()): boolean {
  if (account.disconnectedAt || account.chargesEnabled) return false
  return !account.syncedAt || now.getTime() - new Date(account.syncedAt).getTime() > STALE_MS
}

const INCLUDE: Stripe.V2.Core.AccountRetrieveParams.Include[] = ['configuration.merchant', 'requirements']

export type StoredAccountStatus = AccountStatus & { businessId: string }

/** Reads the account from Stripe and stores its status. Returns null for an account we don't know. */
export async function syncAccount(handle: StripeHandle, accountId: string): Promise<StoredAccountStatus | null> {
  const account = await handle.stripe.v2.core.accounts.retrieve(accountId, { include: INCLUDE })
  return storeAccountStatus(handle, account as unknown as V2AccountLike)
}

export async function storeAccountStatus(handle: StripeHandle, account: V2AccountLike): Promise<StoredAccountStatus | null> {
  // Never store an account from the other mode (a test deployment sharing the database)
  if (account.livemode !== handle.config.livemode) return null
  const status = accountStatus(account)
  const { data, error } = await createAdminClient()
    .from('stripe_accounts')
    .update({
      charges_enabled: status.chargesEnabled,
      payouts_enabled: status.payoutsEnabled,
      details_submitted: status.detailsSubmitted,
      card_payments_status: status.cardPaymentsStatus,
      requirements_due: status.requirementsDue,
      ...(status.closed ? { disconnected_at: new Date().toISOString() } : {}),
      synced_at: new Date().toISOString(),
    })
    .eq('account_id', status.accountId)
    .eq('livemode', status.livemode)
    .select('business_id')
  if (error) throw new Error(`store stripe account: ${error.message}`)
  return data && data.length > 0 ? { ...status, businessId: data[0].business_id } : null
}

/**
 * Creates the business's Stripe account (or a new one after a disconnect) and stores it next to
 * any earlier ones. The idempotency key ties a retry or double click to the same account.
 */
export async function createConnectedAccount(handle: StripeHandle, business: Business, ownerEmail: string | null, userId: string, previousAccountId: string | null): Promise<string> {
  const account = await handle.stripe.v2.core.accounts.create(
    {
      display_name: business.name,
      contact_email: business.contact.email ?? ownerEmail ?? undefined,
      dashboard: 'full',
      identity: { country: 'us' },
      defaults: {
        currency: 'usd',
        responsibilities: { fees_collector: 'stripe', losses_collector: 'stripe' },
      },
      configuration: {
        merchant: { capabilities: { card_payments: { requested: true } } },
      },
      include: INCLUDE,
      metadata: { business_id: business.id },
    },
    { idempotencyKey: `account-create:${business.id}:${handle.config.livemode ? 'live' : 'test'}:${previousAccountId ?? 'first'}` },
  )
  const status = accountStatus(account as unknown as V2AccountLike)
  const { error } = await createAdminClient()
    .from('stripe_accounts')
    .upsert(
      {
        business_id: business.id,
        livemode: handle.config.livemode,
        account_id: account.id,
        charges_enabled: status.chargesEnabled,
        payouts_enabled: status.payoutsEnabled,
        details_submitted: status.detailsSubmitted,
        card_payments_status: status.cardPaymentsStatus,
        requirements_due: status.requirementsDue,
        disconnected_at: null,
        created_by: userId,
        synced_at: new Date().toISOString(),
      },
      { onConflict: 'account_id' },
    )
  if (error) throw new Error(`save stripe account: ${error.message}`)
  return account.id
}

/** Where Stripe sends the owner back to: the Payments page on the app host. */
export function paymentsPageUrl(slug: string, query = ''): string {
  return appUrl(`/${slug}/payments${query}`)
}

/** A one-time Stripe onboarding link for the owner (it expires within minutes). */
export async function onboardingLink(handle: StripeHandle, accountId: string, slug: string): Promise<string> {
  const link = await handle.stripe.v2.core.accountLinks.create({
    account: accountId,
    use_case: {
      type: 'account_onboarding',
      account_onboarding: {
        refresh_url: paymentsPageUrl(slug, '?stripe=refresh'),
        return_url: paymentsPageUrl(slug, '?stripe=return'),
      },
    },
  })
  return link.url
}
