'use server'

import { z } from 'zod'
import { requireBusinessAccess, type BusinessContext } from '@/lib/auth/access'
import { ActionError, parseInput, runAction } from '@/lib/actions'
import { actorOf, recordActivity } from '@/lib/activity'
import { expireBusiness } from '@/lib/cache'
import { createAdminClient } from '@/lib/supabase/admin'
import { maybeOne } from '@/lib/supabase/read'
import { createConnectedAccount, getStripeAccount, onboardingLink, syncAccount, type StripeAccountRow } from './accounts'
import { getStripe, stripeErrorSummary, type StripeHandle } from './stripe'
import { assertRefundable, refundBookingDeposit, refundTarget } from './owner-refund'
import { refundOutcome } from './refunds'
import { closeUnpayableSessions } from './checkout'

/**
 * Payments → Stripe: connect the business's own Stripe account, finish onboarding, refresh its
 * status, disconnect. `payments:manage` (owner, admin). Operators in support mode can see the
 * status, refresh and disconnect, but never onboard: Stripe onboarding is the owner's identity
 * and bank details.
 */

const businessInput = z.object({ businessId: z.string().uuid() })

function stripeOrFail(): StripeHandle {
  const handle = getStripe()
  if (!handle) throw new ActionError('payments_unavailable')
  return handle
}

async function context(input: unknown): Promise<BusinessContext> {
  const { businessId } = parseInput(businessInput, input)
  // The deposits entitlement and the booking rules that make a deposit possible, same as the 3
  // Payments pages. refundDeposit (the booking-detail "Refund" action) skips this on purpose:
  // money already collected must stay refundable even if deposits are turned off afterwards.
  return requireBusinessAccess(businessId, { feature: 'payments' })
}

/** Starts or resumes Stripe onboarding and returns the one-time Stripe link to open. */
export async function startStripeOnboarding(input: unknown) {
  return runAction<{ url: string }>(async () => {
    const ctx = await context(input)
    if (ctx.via === 'operator') throw new ActionError('owner_only')
    const handle = stripeOrFail()
    const { business } = ctx
    try {
      const account = await getStripeAccount(ctx.db, business.id, handle.config.livemode)
      let accountId = account && !account.disconnectedAt ? account.accountId : null
      if (!accountId) {
        accountId = await createConnectedAccount(handle, business, ctx.user.email ?? null, ctx.user.id, account?.accountId ?? null)
        await recordActivity(business.id, actorOf(ctx), 'payments.connect', { livemode: handle.config.livemode })
      }
      return { url: await onboardingLink(handle, accountId, business.slug) }
    } catch (error) {
      if (error instanceof ActionError) throw error
      console.error('[payments] onboarding failed:', stripeErrorSummary(error))
      throw new ActionError('payments_unavailable')
    }
  })
}

/** Reads the account's status from Stripe now (after onboarding, or to check requirements). */
export async function refreshStripeStatus(input: unknown) {
  return runAction<StripeAccountRow | null>(async () => {
    const ctx = await context(input)
    const handle = stripeOrFail()
    const account = await getStripeAccount(ctx.db, ctx.business.id, handle.config.livemode)
    if (!account || account.disconnectedAt) return account
    try {
      await syncAccount(handle, account.accountId)
    } catch (error) {
      console.error('[payments] status refresh failed:', stripeErrorSummary(error))
      throw new ActionError('payments_unavailable')
    }
    expireBusiness(ctx.business.id)
    return getStripeAccount(ctx.db, ctx.business.id, handle.config.livemode)
  })
}

/**
 * Stops taking card deposits through this account. The Stripe account itself stays the
 * business's: a full-dashboard account can't be deleted from here, and refunds for earlier card
 * deposits are then made in the business's own Stripe dashboard.
 */
export async function disconnectStripe(input: unknown) {
  return runAction(async () => {
    const ctx = await context(input)
    const handle = stripeOrFail()
    const { business } = ctx
    const account = await getStripeAccount(ctx.db, business.id, handle.config.livemode)
    if (!account || account.disconnectedAt) return null
    const admin = createAdminClient()
    const { error } = await admin
      .from('stripe_accounts')
      .update({ disconnected_at: new Date().toISOString(), charges_enabled: false })
      .eq('business_id', business.id)
      .eq('account_id', account.accountId)
    if (error) throw new Error(`disconnect stripe: ${error.message}`)
    // Payments in progress on this account are closed: a held time is released like an abandoned hold
    await closeUnpayableSessions(business, { close: { bookingStatus: 'expired', actor: 'system', reason: 'stripe_disconnected' } })
    // The card switch in booking rules is the owner's choice and has one value for both Stripe
    // modes (Preview and production share the database), so it stays as it is: without a
    // chargeable account in this mode, card deposits stop here and only here (cardTerms checks
    // the account per mode), and customers get the manual methods (if any) right away.
    expireBusiness(business.id)
    await recordActivity(business.id, actorOf(ctx), 'payments.disconnect', { livemode: handle.config.livemode })
    return null
  })
}

const refundSchema = z.object({
  businessId: z.string().uuid(),
  bookingId: z.string().uuid(),
  amountCents: z.number().int(),
  note: z.string().trim().max(300).nullable().default(null),
})

/**
 * Bookings and Orders → Refund: returns any part of the card deposit still refundable (partial
 * refunds allowed). Owners and admins, and operators in support mode (logged like every operator
 * action). The customer's refund email comes with the payment emails.
 */
export async function refundDeposit(input: unknown) {
  return runAction<{ result: 'succeeded' | 'pending' }>(async () => {
    const { businessId, bookingId, amountCents, note } = parseInput(refundSchema, input)
    const ctx = await requireBusinessAccess(businessId, { permission: 'payments:manage', whileLocked: true })
    const booking = await maybeOne(ctx.db.from('bookings').select('reference').eq('business_id', businessId).eq('id', bookingId).maybeSingle(), 'booking to refund')
    if (!booking) throw new ActionError('not_found')
    const target = await refundTarget(ctx, bookingId)
    assertRefundable(target, amountCents)
    const result = await refundBookingDeposit(ctx, bookingId, booking.reference, target, amountCents, note)
    expireBusiness(businessId)
    const outcome = refundOutcome(result)
    if (outcome !== 'sent') throw new ActionError(outcome)
    return { result: result as 'succeeded' | 'pending' }
  })
}
