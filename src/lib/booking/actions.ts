'use server'

import { z } from 'zod'
import { requireBusinessAccess } from '@/lib/auth/access'
import { ActionError, parseInput, runAction } from '@/lib/actions'
import { actorOf, recordActivity } from '@/lib/activity'
import { updateBusiness } from '@/lib/businesses/update'
import { expireBusiness } from '@/lib/cache'
import { createAdminClient } from '@/lib/supabase/admin'
import { maybeOne } from '@/lib/supabase/read'
import { bookingRulesSchema, mergeBookingRules, type BookingRules } from './settings'
import { BOOKING_STATUSES, TRANSITIONS, auditEntry, type BookingStatus } from './status'
import { OWNER_ACTIONS, managedRow, planOwnerAction } from './manage'
import { getBooking } from './dashboard'
import { notifyStatusChange } from './notify'
import { ADJUSTABLE_STATUSES, MAX_ADJUSTED_CENTS, adjustPricing } from './prep'
import type { PricingSnapshot } from './pricing'
import type { StatusEmailKind } from './emails'
import { cardSetup } from '@/lib/payments/accounts'
import { stripeMode } from '@/lib/payments/stripe'
import { refundOutcome, type RefundOutcome } from '@/lib/payments/refunds'
import { changeBookingPrice, changeBookingStatus } from './change'
import { assertRefundable, refundBookingDeposit, refundTarget, type RefundTarget } from '@/lib/payments/owner-refund'

const saveRulesSchema = z.object({ businessId: z.string().uuid(), rules: bookingRulesSchema })

/** Settings → Booking rules: merged into businesses.booking_settings, keeping what the tab doesn't edit. */
export async function saveBookingRules(input: unknown) {
  return runAction(async () => {
    const { businessId, rules } = parseInput(saveRulesSchema, input)
    const ctx = await requireBusinessAccess(businessId, { feature: 'bookingRules' })
    const before = ctx.business.bookingSettings
    // Card deposits need the business's Stripe account to be able to charge cards
    if (rules.payments.card && !before.payments.card && (await cardSetup(ctx.db, businessId, stripeMode())) !== 'ready') {
      throw new ActionError('payments_unavailable')
    }
    await updateBusiness(ctx, { booking_settings: mergeBookingRules(before, rules) })
    const changed = (Object.keys(rules) as (keyof BookingRules)[]).filter((k) => JSON.stringify(rules[k]) !== JSON.stringify(before[k]))
    await recordActivity(businessId, actorOf(ctx), 'booking.rules', { fields: changed })
    return null
  })
}

const transitionSchema = z.object({
  businessId: z.string().uuid(),
  bookingId: z.string().uuid(),
  action: z.enum(OWNER_ACTIONS),
  /** The status and version the dashboard showed; the change applies only if the booking is still that */
  expectedStatus: z.enum(BOOKING_STATUSES),
  expectedVersion: z.number().int(),
  message: z.string().trim().max(500).nullable().default(null),
  /** Decline or cancel: also refund this much of the card deposit (payments:manage) */
  refundCents: z.number().int().min(0).nullable().default(null),
})

/**
 * Bookings and Orders → confirm, decline, cancel, mark ready, complete, no-show, reopen, deposit received. Planned from
 * the row as it is now, swapped in the database only if nobody changed it meanwhile, then the
 * customer gets the matching email. A decline or cancel can refund the card deposit too: checked
 * first, refunded after the status changed; a refund Stripe refuses leaves the booking canceled
 * and is reported, so it can be retried from the booking.
 */
export async function transitionBooking(input: z.input<typeof transitionSchema>) {
  return runAction<{ status: BookingStatus; emailed: boolean; refund: RefundOutcome | null }>(async () => {
    const { businessId, bookingId, action, expectedStatus, expectedVersion, message, refundCents } = parseInput(transitionSchema, input)
    const permission = action === 'deposit_received' ? 'bookings:manage' : (TRANSITIONS[action].permission ?? 'bookings:manage')
    // The permission varies by action; the booking entitlement is the same for all of them
    const ctx = await requireBusinessAccess(businessId, { feature: 'manageBookings', permission })
    const booking = await getBooking(ctx.db, businessId, bookingId)
    if (!booking) throw new ActionError('not_found')
    // Decided on the booking as the owner saw it: anything since (a card payment, another member) refuses
    if (booking.status !== expectedStatus || booking.version !== expectedVersion) throw new ActionError('changed')
    const planned = planOwnerAction(managedRow(booking), action)
    if (!planned.ok) throw new ActionError('changed')
    const { plan } = planned
    // Closing a booking that holds card money is a refund decision (planOwnerAction's permissions)
    if (!plan.permissions.every(ctx.can)) throw new ActionError(ctx.can('payments:manage') ? 'forbidden' : 'refund_permission')
    const refunding = refundCents !== null && refundCents > 0
    let target: RefundTarget | null = null
    if (refunding) {
      if (action !== 'decline' && action !== 'cancel') throw new ActionError('invalid')
      if (!ctx.can('payments:manage')) throw new ActionError('forbidden')
      target = await refundTarget(ctx, bookingId)
      assertRefundable(target, refundCents)
    }

    const audit = auditEntry({ actor: 'owner', actorId: ctx.user.id, action: action === 'deposit_received' ? 'payment_received' : action, from: booking.status, to: plan.to, note: message })
    // The checks above are what authorize it; the booking must still be the one the owner saw
    // (a card payment since would be overwritten by plan.payment, or change the refund decision)
    const changed = await changeBookingStatus(ctx.business, { bookingId, expectedStatus, expectedVersion, to: plan.to, audit, payment: plan.payment })
    if (!changed.ok) throw new ActionError(changed.refusal)
    // Money first: the refund the owner asked for, right after the change it goes with
    let refund: RefundOutcome | null = null
    if (refunding && target) {
      try {
        refund = refundOutcome(await refundBookingDeposit(ctx, bookingId, booking.reference, target, refundCents, message))
      } catch (error) {
        console.error('[booking] refund after', action, 'failed:', error instanceof Error ? error.message : error)
        refund = 'refund_failed'
      }
    }
    // Follow-ups, none of which can fail the change (open payment pages were closed with it)
    const emailed = plan.email
      ? await notifyStatusChange({
          business: ctx.business,
          booking,
          kind: plan.email,
          // The audit entry just appended is number audit.length + 1
          occurrence: booking.audit.length + 1,
          status: plan.to,
          message,
        })
      : false
    await recordActivity(businessId, actorOf(ctx), `booking.${action}`, { booking: booking.reference, from: booking.status, to: plan.to, emailed, ...(refund ? { refund } : {}) })
    expireBusiness(businessId)
    return { status: plan.to, emailed, refund }
  })
}

const adjustSchema = z.object({
  businessId: z.string().uuid(),
  bookingId: z.string().uuid(),
  expectedStatus: z.enum(BOOKING_STATUSES),
  /** The version the dashboard showed: the new deposit is computed from that booking */
  expectedVersion: z.number().int(),
  finalCents: z.number().int().min(0).max(MAX_ADJUSTED_CENTS),
  note: z.string().trim().max(300).nullable().default(null),
  message: z.string().trim().max(500).nullable().default(null),
  /** Also confirm a pending order (the "Set price and confirm" button) */
  confirm: z.boolean().default(false),
})

/**
 * Orders → set or change the final price (ported from Preordy's price adjustment). The total
 * becomes final, the deposit is recomputed with the order's rule unless already received, and
 * the customer is emailed: confirmed with the price, or told the price changed. With `confirm`, a
 * pending order is then confirmed; both steps check the status the dashboard showed.
 */
export async function adjustOrderPrice(input: z.input<typeof adjustSchema>) {
  return runAction<{ status: BookingStatus; emailed: boolean }>(async () => {
    const { businessId, bookingId, expectedStatus, expectedVersion, finalCents, note, message, confirm } = parseInput(adjustSchema, input)
    const ctx = await requireBusinessAccess(businessId, { feature: 'manageBookings' })
    const booking = await getBooking(ctx.db, businessId, bookingId)
    if (!booking || booking.type !== 'preorder') throw new ActionError('not_found')
    if (booking.status !== expectedStatus || booking.version !== expectedVersion || !ADJUSTABLE_STATUSES.includes(booking.status)) throw new ActionError('changed')
    if (confirm && booking.status !== 'pending') throw new ActionError('changed')

    const admin = createAdminClient()
    const row = await maybeOne(admin.from('bookings').select('pricing_snapshot').eq('id', bookingId).eq('business_id', businessId).maybeSingle(), 'booking pricing')
    if (!row) throw new ActionError('not_found')
    const before = row.pricing_snapshot as unknown as PricingSnapshot
    const next = adjustPricing(before, booking.payment, finalCents, note || null, ctx.business.bookingSettings.deposit)
    const priceAudit = auditEntry({ actor: 'owner', actorId: ctx.user.id, action: 'price_adjusted', from: booking.status, to: booking.status, note: note || null })
    // The new deposit was computed from the booking as read: a payment recorded since refuses it
    const priced = await changeBookingPrice(ctx.business, {
      bookingId,
      expectedStatus: booking.status,
      expectedVersion,
      pricing: next.pricing,
      payment: next.payment,
      adjustCents: finalCents - (before.adjustment?.fromCents ?? before.totalCents),
      note: note || null,
      audit: priceAudit,
    })
    if (!priced.ok) throw new ActionError(priced.refusal)
    let status = booking.status
    let transitions = 1
    if (confirm) {
      const audit = auditEntry({ actor: 'owner', actorId: ctx.user.id, action: 'confirm', from: 'pending', to: 'confirmed', note: message })
      // On the booking as the price change left it: anything in between refuses, and the price stays saved for another try
      const confirmed = await changeBookingStatus(ctx.business, { bookingId, expectedStatus: 'pending', expectedVersion: priced.version, to: 'confirmed', audit })
      if (!confirmed.ok) throw new ActionError(confirmed.refusal)
      status = 'confirmed'
      transitions = 2
    }

    const kind: StatusEmailKind = confirm ? 'confirmed' : 'updated'
    // Before confirming, a pending order's price change waits for the confirmation email
    const emailed = confirm || status !== 'pending'
      ? await notifyStatusChange({
          business: ctx.business,
          booking,
          kind,
          occurrence: booking.audit.length + transitions,
          status,
          message,
        })
      : false
    await recordActivity(businessId, actorOf(ctx), 'booking.price_adjusted', { booking: booking.reference, from: before.totalCents, to: finalCents, confirmed: confirm, emailed })
    expireBusiness(businessId)
    return { status, emailed }
  })
}
