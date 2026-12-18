import type { Json } from '@/lib/db/types'
import { currentSubscription, extraBillingSubscriptions, lapseCause, unlockCause, type SubscriptionLike } from './current'
import { billsOrOwes } from './statuses'
import type { BillingState } from './state'

/**
 * Which billing emails should exist for a business, decided from the business as it is **now** —
 * its billing row and its subscriptions — never from having watched a change happen.
 *
 * This is the rule behind the whole announce step (src/lib/billing/tick.ts, notify.ts). Before it,
 * the emails were picked from the delta `record_subscription` handed back (what the status was
 * before, whether the lock had just gone on). A delta is consumed once: a Stripe event whose
 * follow-up failed stored the same state again on its retry, the delta came back empty, and the
 * emails were never queued at all. Deriving from state means a retry — or the tick days later —
 * asks for exactly the same set, and the outbox's idempotency key (one row per kind, occurrence
 * and address) is what makes each one go out once. "Have we said this yet?" is the outbox's
 * question, not ours.
 *
 * So every request here must have an `occurrence` that is a *fact about the state*, stable for as
 * long as that state lasts and different for the next one: the lock's own timestamp, the invoice
 * that failed, the date a subscription is set to end. `lastLockedAt` exists for exactly this
 * reason — it keeps the lock an "unlocked" email is about on the row after the lock is lifted, so
 * the one email that is inherently about a transition still has a fact to key on.
 *
 * Each email is checked again for truth when it is built (`buildBillingEmail`), so a request for
 * something that stopped being true between queueing and sending is dropped there.
 */
export const OWNER_KINDS = ['billing_offer', 'billing_lapsing', 'billing_locked', 'billing_unlocked', 'billing_ending'] as const
export const OPERATOR_KINDS = ['operator_subscribed', 'operator_lapsing', 'operator_duplicate'] as const

export type OwnerEmailKind = (typeof OWNER_KINDS)[number]
export type OperatorEmailKind = (typeof OPERATOR_KINDS)[number]
export type BillingEmailKind = OwnerEmailKind | OperatorEmailKind

export function isOwnerKind(kind: string): kind is OwnerEmailKind {
  return (OWNER_KINDS as readonly string[]).includes(kind)
}

export function isBillingKind(kind: string): kind is BillingEmailKind {
  return isOwnerKind(kind) || (OPERATOR_KINDS as readonly string[]).includes(kind)
}

export interface BillingEmailRequest {
  kind: BillingEmailKind
  /** What makes this email this email, so the same state asks for it once: a lock time, an invoice, a date */
  occurrence: string
  params?: Record<string, Json | undefined>
}

/** A subscription as the announce rule needs it (src/lib/billing/data.ts rows satisfy this) */
export interface AnnounceSubscription extends SubscriptionLike {
  cancelAt: string | null
  latestInvoiceId: string | null
  plan: string | null
}

export interface AnnounceFacts {
  billing: { state: BillingState; lapseAt: string | null; lockedAt: string | null; lastLockedAt: string | null }
  subscriptions: readonly AnnounceSubscription[]
}

export function billingEmailsFor(facts: AnnounceFacts): BillingEmailRequest[] {
  const { billing, subscriptions } = facts
  const out: BillingEmailRequest[] = []
  const current = currentSubscription(subscriptions)

  // A subscription that bills or owes a payment: the operator hears of it once, ever. Keyed on the
  // subscription, so a second one is its own email — and an abandoned checkout, which never bills,
  // is none at all.
  for (const s of subscriptions) {
    if (billsOrOwes(s.status)) out.push({ kind: 'operator_subscribed', occurrence: s.id, params: { subscription: s.id, plan: s.plan } })
  }

  // Every lockout countdown warns the owner (and tells the operator), whatever started it: a
  // failed payment, a trial that ended without a card, a subscription that ended. The countdown is
  // the fact, so the warning follows it rather than a list of statuses. Keyed on the countdown and
  // its reason, then the subscription and invoice it is about: the same countdown read again is
  // the same email, a new failed invoice or a change of reason (failing, then canceled) is a new one.
  const lapse = lapseCause(billing.lapseAt, subscriptions)
  if (lapse) {
    const sub = lapse.subscription
    const occurrence = [billing.lapseAt, lapse.reason, sub?.id ?? 'none', sub?.latestInvoiceId ?? 'none'].join(':')
    const params = { reason: lapse.reason, subscription: sub?.id ?? null, status: sub?.status ?? null }
    out.push({ kind: 'billing_lapsing', occurrence, params })
    out.push({ kind: 'operator_lapsing', occurrence, params })
  }

  // The lock, keyed on itself; once lifted, the lock it lifted is what the unlock email is about,
  // and why it was lifted (a payment, or nothing owed anymore) is part of what it says
  if (billing.lockedAt) out.push({ kind: 'billing_locked', occurrence: billing.lockedAt })
  else if (billing.lastLockedAt) {
    const reason = unlockCause(subscriptions)
    out.push({ kind: 'billing_unlocked', occurrence: `${billing.lastLockedAt}:${reason}`, params: { reason } })
  }

  // A date it is set to end on, until it has (then the countdown above says so)
  if (current?.cancelAt && current.status !== 'canceled') {
    out.push({ kind: 'billing_ending', occurrence: `${current.id}:${current.cancelAt}`, params: { subscription: current.id, endsAt: current.cancelAt } })
  }

  const extras = extraBillingSubscriptions(subscriptions)
  if (extras.length) {
    const duplicates = extras.map((e) => e.id)
    out.push({ kind: 'operator_duplicate', occurrence: `${current?.id ?? 'none'}:${duplicates.join('+')}`, params: { current: current?.id ?? null, duplicates } })
  }

  return out
}
