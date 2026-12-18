import 'server-only'
import Stripe from 'stripe'
import { createAdminClient } from '@/lib/supabase/admin'
import { backoffAt } from '@/lib/retry'
import type { StripeResourceRef } from './events'
import { stripeErrorSummary, type StripeHandle } from './stripe'
import { syncStripeResource, type SyncOutcome } from './sync'

/**
 * The Stripe event inbox (inscrivo.stripe_events, migration 20261215045812). Every event is
 * handled through processStripeEvent, whether a webhook delivered it or the tick replays it:
 * claim it (once at a time), sync the Stripe object it names, then mark it processed, or record
 * the failure with its next attempt. An event keeps its own schedule, oldest due first, so a
 * failing one never holds up the others; after MAX_EVENT_ATTEMPTS it is given up on (dead_at,
 * with last_error) rather than retried forever.
 */

/** If a claim never finishes (the function died), the tick tries again after this long */
export const EVENT_GRACE_MIN = 5
/** Backoff between failed attempts: 5 min doubling up to 6 h; 8 attempts span about 16 h */
export const EVENT_BACKOFF_MIN = 5
export const EVENT_MAX_BACKOFF_MIN = 6 * 60
export const MAX_EVENT_ATTEMPTS = 8

export interface InboxEvent {
  id: string
  type: string
  livemode: boolean
  /** The connected account the event came from (v2 account events: the account they name); null for the platform's own events (billing) */
  account: string | null
  ref: StripeResourceRef
}

export type ProcessedEvent =
  | { status: 'done'; outcome: SyncOutcome }
  | { status: 'duplicate' }
  | { status: 'failed'; error: string }

export async function processStripeEvent(handle: StripeHandle, event: InboxEvent, now = new Date()): Promise<ProcessedEvent> {
  const attempts = await claimEvent(event, now)
  if (attempts === null) return { status: 'duplicate' }
  try {
    const outcome = await syncStripeResource(handle, { ref: event.ref, account: event.account })
    await finishEvent(event.id)
    return { status: 'done', outcome }
  } catch (err) {
    const error = failureText(err)
    console.error(`[stripe] ${event.type} ${event.id} failed (attempt ${attempts}):`, error)
    await finishEvent(event.id, { error, retryAt: backoffAt({ attempts, now: new Date(), baseMin: EVENT_BACKOFF_MIN, maxMin: EVENT_MAX_BACKOFF_MIN }) })
    return { status: 'failed', error }
  }
}

/** Why handling failed, for last_error: a Stripe error's summary (never its request), or our own message. */
function failureText(err: unknown): string {
  if (err instanceof Stripe.errors.StripeError || !(err instanceof Error)) return stripeErrorSummary(err)
  return `${err.name}: ${err.message}`
}

/** Claims the event; returns its attempt number, or null while another claim holds it or once it's processed. */
async function claimEvent(e: InboxEvent, now: Date): Promise<number | null> {
  const { data, error } = await createAdminClient().rpc('claim_stripe_event', {
    p_id: e.id,
    p_type: e.type,
    // Platform events have no connected account
    p_account: e.account as string,
    p_livemode: e.livemode,
    p_resource_kind: e.ref.kind,
    p_resource_id: e.ref.id,
    p_retry_at: new Date(now.getTime() + EVENT_GRACE_MIN * 60_000).toISOString(),
  })
  if (error) throw new Error(`claim stripe event: ${error.message}`)
  return typeof data === 'number' ? data : null
}

async function finishEvent(id: string, failure?: { error: string; retryAt: Date }): Promise<void> {
  const { error } = await createAdminClient().rpc('finish_stripe_event', {
    p_id: id,
    ...(failure ? { p_error: failure.error, p_retry_at: failure.retryAt.toISOString(), p_max_attempts: MAX_EVENT_ATTEMPTS } : {}),
  })
  if (error) console.error('[stripe] finish event failed:', error.message)
}
