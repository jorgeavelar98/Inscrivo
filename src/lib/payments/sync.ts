import 'server-only'
import type Stripe from 'stripe'
import type { Json } from '@/lib/db/types'
import { createAdminClient } from '@/lib/supabase/admin'
import { maybeOne } from '@/lib/supabase/read'
import { recordActivity } from '@/lib/activity'
import { expireBusiness } from '@/lib/cache'
import type { StripeHandle } from './stripe'
import type { StripeResourceRef } from './events'
import { refundRowStatus } from './refunds'
import { syncAccount } from './accounts'
import { settleRefund, syncCheckoutSession, type AppliedOutcome } from './checkout'
import { notifyDisputeOpened } from './notify'
import { disputeOpen } from './summary'
import { syncSubscription, type SubscriptionOutcome } from '@/lib/billing/sync'

/**
 * Brings one Stripe object into the database, as Stripe reports it now. This is all handling a
 * Stripe event means (the webhook routes and the tick's replay both end here, through
 * processStripeEvent), so a late, repeated or replayed event can only store the latest state.
 * Every write is idempotent in the database, and refunds and disputes carry when their Stripe
 * read started, so of two reads that race, the older one changes nothing.
 *
 * Adding a kind of Stripe object: map its events in events.ts (paymentEventResource), then add
 * its case here.
 */
export type SyncOutcome =
  | AppliedOutcome
  | 'refund_settled'
  | 'dispute_recorded'
  | 'account_synced'
  | 'unknown_account'
  | 'unknown_payment'
  | SubscriptionOutcome

export async function syncStripeResource(handle: StripeHandle, target: { ref: StripeResourceRef; account: string | null }): Promise<SyncOutcome> {
  const { ref, account } = target
  // What businesses pay Inscrivo: the platform's own account, no connected account behind it
  // A Stripe event is retried until it succeeds: a follow-up that fails fails it
  if (ref.kind === 'subscription') return syncSubscription(handle, ref.id, { onFailure: 'throw' })
  if (ref.kind === 'account') {
    const stored = await syncAccount(handle, ref.id)
    if (!stored) return 'unknown_account'
    expireBusiness(stored.businessId)
    return 'account_synced'
  }

  // Payment objects live on a business's connected account
  if (!account) throw new Error(`${ref.kind} event without a connected account`)
  const businessId = await businessForAccount(account, handle.config.livemode)
  if (!businessId) return 'unknown_account'
  const opts = { stripeAccount: account }
  switch (ref.kind) {
    case 'checkout_session': {
      const business = await businessRef(businessId)
      if (!business) return 'unknown_account'
      // Emails after a payment: a failure fails the event, which is retried
      return syncCheckoutSession(handle, account, ref.id, { business, onFailure: 'throw' })
    }
    case 'charge': {
      const fetchedAt = new Date()
      const refunds = (await handle.stripe.refunds.list({ charge: ref.id, limit: 100 }, opts)).data
      let settled = false
      for (const refund of refunds) settled = (await syncRefund(handle, { account, businessId, refund, fetchedAt })) || settled
      return settled ? 'refund_settled' : 'unknown_payment'
    }
    case 'refund': {
      const fetchedAt = new Date()
      const refund = await handle.stripe.refunds.retrieve(ref.id, {}, opts)
      return (await syncRefund(handle, { account, businessId, refund, fetchedAt })) ? 'refund_settled' : 'unknown_payment'
    }
    case 'dispute': {
      const fetchedAt = new Date()
      const dispute = await handle.stripe.disputes.retrieve(ref.id, {}, opts)
      return syncDispute(handle, { account, businessId, dispute, fetchedAt })
    }
    default:
      throw new Error(`unknown Stripe resource kind: ${String((ref as { kind: unknown }).kind)}`)
  }
}

/**
 * The business behind a connected account in this mode. Every account a business has connected
 * stays in stripe_accounts, so a disconnected one still counts: refunds and disputes keep
 * arriving for its earlier payments.
 */
async function businessForAccount(accountId: string, livemode: boolean): Promise<string | null> {
  const account = await maybeOne(createAdminClient().from('stripe_accounts').select('business_id').eq('account_id', accountId).eq('livemode', livemode).maybeSingle(), 'business for account')
  return account?.business_id ?? null
}

async function businessRef(businessId: string): Promise<{ id: string; slug: string } | null> {
  return maybeOne(createAdminClient().from('businesses').select('id, slug').eq('id', businessId).maybeSingle(), 'business')
}

/** The deposit a Stripe payment intent paid, only within this business and its account. */
async function depositFor(businessId: string, accountId: string, intentId: string) {
  return maybeOne(createAdminClient()
    .from('payments')
    .select('id, booking_id')
    .eq('business_id', businessId)
    .eq('stripe_account_id', accountId)
    .eq('stripe_payment_intent_id', intentId)
    .eq('kind', 'deposit')
    .maybeSingle(), 'deposit for payment intent')
}

function intentOf(value: string | { id: string } | null | undefined): string | null {
  return typeof value === 'string' ? value : value?.id ?? null
}

/**
 * A refund as Stripe reports it. Refunds this platform made carry their row's id in metadata
 * (set aside by reserve_refund before Stripe was asked), so a sync that runs before our own write
 * updates that row instead of adding a second one. Anything else (the business refunding in its
 * own Stripe dashboard) becomes a new refund row.
 */
async function syncRefund(handle: StripeHandle, r: { account: string; businessId: string; refund: Stripe.Refund; fetchedAt: Date }): Promise<boolean> {
  const intentId = intentOf(r.refund.payment_intent)
  if (!intentId) return false
  const deposit = await depositFor(r.businessId, r.account, intentId)
  if (!deposit) return false

  let rowId: string | null = r.refund.metadata?.refund_row_id ?? null
  if (rowId) {
    // Trust the id only for a refund row of this very deposit
    const row = await maybeOne(createAdminClient().from('payments').select('id').eq('id', rowId).eq('refund_of', deposit.id).maybeSingle(), 'refund row')
    if (!row) rowId = null
  }
  await settleRefund(handle, {
    refundRowId: rowId,
    stripeRefundId: r.refund.id,
    intentId,
    amountCents: r.refund.amount,
    status: refundRowStatus(r.refund.status),
    fetchedAt: r.fetchedAt,
  }, 'throw')
  return true
}

/** settle_dispute's answer */
interface SettledDispute {
  outcome: 'ok' | 'stale' | 'unknown_payment' | 'mismatch'
  booking_id?: string
  opened?: boolean
  closed?: boolean
}

/**
 * A dispute as Stripe reports it (settle_dispute). The owner is told, and the activity log
 * written, only when the database says this dispute is new or has just been decided, so a
 * repeated or replayed event never logs or emails twice.
 */
async function syncDispute(handle: StripeHandle, d: { account: string; businessId: string; dispute: Stripe.Dispute; fetchedAt: Date }): Promise<SyncOutcome> {
  const { dispute } = d
  const intentId = intentOf(dispute.payment_intent)
  if (!intentId) return 'unknown_payment'
  const due = dispute.evidence_details?.due_by
  const dueBy = due ? new Date(due * 1000).toISOString() : null
  const { data, error } = await createAdminClient().rpc('settle_dispute', {
    p: {
      business_id: d.businessId,
      account_id: d.account,
      livemode: handle.config.livemode,
      payment_intent_id: intentId,
      stripe_dispute_id: dispute.id,
      status: dispute.status,
      reason: dispute.reason,
      amount_cents: dispute.amount,
      currency: dispute.currency,
      due_by: dueBy,
      fetched_at: d.fetchedAt.toISOString(),
    } as unknown as Json,
  })
  if (error) throw new Error(`settle dispute: ${error.message}`)
  const settled = data as unknown as SettledDispute
  if (settled.outcome === 'unknown_payment' || settled.outcome === 'mismatch') return 'unknown_payment'
  if (settled.outcome !== 'ok' || !settled.booking_id) return 'dispute_recorded'

  const details = { booking_id: settled.booking_id, amount_cents: dispute.amount, status: dispute.status, reason: dispute.reason }
  const system = { userId: null, email: null, via: 'system' as const }
  if (settled.opened) await recordActivity(d.businessId, system, 'payments.dispute_opened', details)
  // While the dispute is open, not only when first seen: a retried event sends the alert if an
  // earlier try failed (it goes out once)
  if (disputeOpen(dispute.status)) {
    await notifyDisputeOpened({ businessId: d.businessId, bookingId: settled.booking_id, disputeId: dispute.id, amountCents: dispute.amount, dueBy, onFailure: 'throw' })
  }
  if (settled.closed) await recordActivity(d.businessId, system, 'payments.dispute_closed', details)
  return 'dispute_recorded'
}
