/**
 * What each Stripe event means, as pure functions. An event only says *which* Stripe object
 * changed: handling it means reading that object from Stripe now and storing what it says
 * (src/lib/payments/sync.ts), never trusting the event's copy, which can be late, repeated or out
 * of order. The webhook routes verify an event, map it to its object here, and hand it to
 * processStripeEvent (src/lib/payments/webhook-events.ts); the tick replays the same object
 * later if handling failed. Unknown events map to nothing and are acknowledged, so adding an
 * event type in Stripe never breaks delivery.
 */

export type StripeResourceKind = 'checkout_session' | 'charge' | 'refund' | 'dispute' | 'account' | 'subscription'

/** The Stripe object an event is about (stored on its inscrivo.stripe_events row). */
export interface StripeResourceRef {
  kind: StripeResourceKind
  id: string
}

/** Payment events, from the Connect endpoint (/api/stripe/webhook): the object each one names. */
export function paymentEventResource(type: string, object: { id?: string | null; object?: string | null } | null | undefined): StripeResourceRef | null {
  const id = object?.id
  if (!id) return null
  switch (type) {
    case 'checkout.session.completed':
    case 'checkout.session.async_payment_succeeded':
    case 'checkout.session.async_payment_failed':
    case 'checkout.session.expired':
      return { kind: 'checkout_session', id }
    // A charge's refunds are listed again from Stripe (a refund made in the business's own
    // dashboard arrives this way)
    case 'charge.refunded':
      return { kind: 'charge', id }
    case 'charge.refund.updated':
      return { kind: 'refund', id }
    case 'charge.dispute.created':
    case 'charge.dispute.updated':
    case 'charge.dispute.closed':
    case 'charge.dispute.funds_withdrawn':
    case 'charge.dispute.funds_reinstated':
      return { kind: 'dispute', id }
    default:
      return null
  }
}

/**
 * Billing events, from the platform's own endpoint (/api/stripe/billing): what businesses pay
 * Inscrivo. Every one of them is about a subscription, whichever object carries the event: the
 * subscription itself, the invoice a renewal made, or the Checkout session that started it. The
 * event names that subscription (an id read off the event, not any state from it) and the sync
 * reads the subscription from Stripe (src/lib/billing/sync.ts). A session or invoice that belongs
 * to no subscription (a one-time payment) names nothing and is acknowledged.
 */
export function billingEventResource(type: string, object: unknown): StripeResourceRef | null {
  if (!object || typeof object !== 'object') return null
  const o = object as { id?: string | null; subscription?: unknown; mode?: string | null; parent?: { subscription_details?: { subscription?: unknown } | null } | null }
  const idOf = (v: unknown): string | null => (typeof v === 'string' && v ? v : v && typeof v === 'object' && typeof (v as { id?: unknown }).id === 'string' ? (v as { id: string }).id : null)
  let id: string | null
  switch (type) {
    case 'customer.subscription.created':
    case 'customer.subscription.updated':
    case 'customer.subscription.deleted':
      id = idOf(o.id)
      break
    case 'invoice.paid':
    case 'invoice.payment_failed':
      id = idOf(o.parent?.subscription_details?.subscription)
      break
    case 'checkout.session.completed':
    case 'checkout.session.async_payment_succeeded':
    case 'checkout.session.async_payment_failed':
      id = o.mode === 'subscription' ? idOf(o.subscription) : null
      break
    default:
      return null
  }
  return id ? { kind: 'subscription', id } : null
}

/** The events the billing endpoint should be subscribed to (Stripe dashboard setup, docs/runbook-phase-8.md). */
export const BILLING_EVENT_TYPES = [
  'checkout.session.completed',
  'checkout.session.async_payment_succeeded',
  'checkout.session.async_payment_failed',
  'customer.subscription.created',
  'customer.subscription.updated',
  'customer.subscription.deleted',
  'invoice.paid',
  'invoice.payment_failed',
] as const

/** The payment events the Connect endpoint should be subscribed to (Stripe dashboard setup). */
export const PAYMENT_EVENT_TYPES = [
  'checkout.session.completed',
  'checkout.session.async_payment_succeeded',
  'checkout.session.async_payment_failed',
  'checkout.session.expired',
  'charge.refunded',
  'charge.refund.updated',
  'charge.dispute.created',
  'charge.dispute.updated',
  'charge.dispute.closed',
] as const

const ACCOUNT_SYNC_EVENTS = new Set([
  'v2.core.account.updated',
  'v2.core.account.closed',
  'v2.core.account[requirements].updated',
  'v2.core.account[configuration.merchant].updated',
  'v2.core.account[configuration.merchant].capability_status_updated',
  'v2.core.account[identity].updated',
  'v2.core.account[defaults].updated',
])

/** Thin v2 account events, from the event destination (/api/stripe/accounts): the account they name. */
export function accountEventResource(type: string, accountId: string | null | undefined): StripeResourceRef | null {
  if (!accountId || !ACCOUNT_SYNC_EVENTS.has(type)) return null
  return { kind: 'account', id: accountId }
}

export const ACCOUNT_EVENT_TYPES = [
  'v2.core.account.updated',
  'v2.core.account.closed',
  'v2.core.account[requirements].updated',
  'v2.core.account[configuration.merchant].updated',
  'v2.core.account[configuration.merchant].capability_status_updated',
] as const

/** What a Checkout session, read from Stripe now, means for its payment. */
export type SessionState = 'paid' | 'processing' | 'failed' | 'open' | 'expired'

/**
 * A Checkout session as Stripe reports it now. A completed session can still be unpaid while a
 * delayed method settles; Stripe returns its PaymentIntent to `requires_payment_method` when a
 * payment attempt fails, and a canceled one won't be paid, so both mean the payment failed. Needs
 * the session's payment_intent expanded to tell those apart; without it, unpaid means processing.
 */
export function sessionState(session: {
  status: string | null
  payment_status: string | null
  payment_intent?: string | { status?: string | null } | null
}): SessionState {
  if (session.payment_status === 'paid') return 'paid'
  if (session.status === 'expired') return 'expired'
  if (session.status !== 'complete') return 'open'
  const intent = session.payment_intent && typeof session.payment_intent === 'object' ? session.payment_intent : null
  if (intent?.status === 'requires_payment_method' || intent?.status === 'canceled') return 'failed'
  return 'processing'
}

/** The parts of a v2 Account we read (a structural subset of Stripe.V2.Core.Account). */
export interface V2AccountLike {
  id: string
  livemode: boolean
  closed?: boolean
  configuration?: {
    merchant?: {
      capabilities?: {
        card_payments?: { status: string }
        stripe_balance?: { payouts?: { status: string } }
      }
    }
  }
  requirements?: {
    entries?: Array<{ description: string; awaiting_action_from: string; minimum_deadline: { status: string } }>
  }
}

export interface AccountStatus {
  accountId: string
  livemode: boolean
  chargesEnabled: boolean
  payoutsEnabled: boolean
  /** Onboarding finished: nothing is waiting on the business now */
  detailsSubmitted: boolean
  cardPaymentsStatus: string | null
  /** What the business still has to provide (Stripe's descriptions), due now or overdue */
  requirementsDue: string[]
  closed: boolean
}

/** The row we keep in stripe_accounts, from a v2 Account. */
export function accountStatus(account: V2AccountLike): AccountStatus {
  const caps = account.configuration?.merchant?.capabilities
  const card = caps?.card_payments?.status ?? null
  const payouts = caps?.stripe_balance?.payouts?.status ?? null
  const due = (account.requirements?.entries ?? []).filter(
    (e) => e.awaiting_action_from === 'user' && (e.minimum_deadline.status === 'currently_due' || e.minimum_deadline.status === 'past_due'),
  )
  const closed = Boolean(account.closed)
  return {
    accountId: account.id,
    livemode: account.livemode,
    chargesEnabled: !closed && card === 'active',
    payoutsEnabled: !closed && payouts === 'active',
    detailsSubmitted: due.length === 0 && card !== null,
    cardPaymentsStatus: card,
    requirementsDue: [...new Set(due.map((e) => e.description))],
    closed,
  }
}
