import 'server-only'
import type { BusinessContext } from '@/lib/auth/access'
import type { Db } from '@/lib/supabase/types'
import { ActionError } from '@/lib/actions'
import { actorOf, recordActivity } from '@/lib/activity'
import { issueRefund } from './checkout'
import type { RefundResult } from './refunds'
import { checkRefund } from './refunds'
import { getStripe } from './stripe'
import { cardSummary, type CardSummary } from './summary'

/**
 * The business refunds (part of) a booking's card deposit: from the booking's Refund button, or
 * with a cancel or decline. Shared by refundDeposit and transitionBooking; both have already
 * checked `payments:manage`. Reads through the member's own client (RLS), then refunds on the
 * business's Stripe account.
 */

const COLUMNS = 'id, kind, method, status, amount_cents, refunded_cents, dispute_status, unapplied_reason, refund_of, stripe_account_id, stripe_payment_intent_id, livemode'

export interface RefundTarget {
  card: CardSummary
  accountId: string
  intentId: string
}

/** The booking's card deposit in this deployment's mode, refundable or not; null without one. */
export async function refundTarget(ctx: BusinessContext, bookingId: string): Promise<RefundTarget | null> {
  return refundTargetIn(ctx.db, ctx.business.id, bookingId)
}

/**
 * The same, read through `db`: the member's client (RLS) for the business's own refunds, the
 * admin client for a customer canceling their booking (who has no session).
 */
export async function refundTargetIn(db: Db, businessId: string, bookingId: string): Promise<RefundTarget | null> {
  const handle = getStripe()
  if (!handle) return null
  const { data, error } = await db.from('payments').select(COLUMNS).eq('business_id', businessId).eq('booking_id', bookingId).eq('livemode', handle.config.livemode)
  if (error) throw new Error(`load payments: ${error.message}`)
  const rows = data ?? []
  const card = cardSummary(rows, handle.config.livemode)
  const deposit = card && rows.find((r) => r.id === card.depositId)
  if (!card || !deposit?.stripe_account_id || !deposit.stripe_payment_intent_id) return null
  return { card, accountId: deposit.stripe_account_id, intentId: deposit.stripe_payment_intent_id }
}

/** Throws the client's error code unless `amountCents` can be refunded from `target`. */
export function assertRefundable(target: RefundTarget | null, amountCents: number): asserts target is RefundTarget {
  if (!target) throw new ActionError('not_found')
  const check = checkRefund(amountCents, target.card.refundableCents)
  if (!check.ok) throw new ActionError(check.code)
}

export async function refundBookingDeposit(ctx: BusinessContext, bookingId: string, reference: string, target: RefundTarget, amountCents: number, note: string | null): Promise<RefundResult> {
  const handle = getStripe()
  if (!handle) throw new ActionError('payments_unavailable')
  const result = await issueRefund(handle, {
    accountId: target.accountId,
    paymentId: target.card.depositId,
    intentId: target.intentId,
    amountCents,
    actor: ctx.via === 'operator' ? 'operator' : 'owner',
    actorId: ctx.user.id,
    note,
  })
  await recordActivity(ctx.business.id, actorOf(ctx), 'payments.refund', { booking: reference, amount_cents: amountCents, result })
  return result
}
