'use server'

import { z } from 'zod'
import { requireBusinessAccess } from '@/lib/auth/access'
import { ActionError, parseInput, runAction } from '@/lib/actions'
import { actorOf, recordActivity } from '@/lib/activity'
import { updateBusiness } from '@/lib/businesses/update'
import { expireBusiness } from '@/lib/cache'
import type { Json } from '@/lib/db/types'
import { createAdminClient } from '@/lib/supabase/admin'
import { bookingRulesSchema, enabledManualMethods, mergeBookingRules, type BookingRules, type BookingSettings } from './settings'
import { BOOKING_STATUSES, TRANSITIONS, auditEntry, type BookingStatus, type PaymentSnapshot } from './status'
import { OWNER_ACTIONS, planOwnerAction } from './manage'
import { getBooking, type DashboardBooking } from './dashboard'
import { notifyStatusChange } from './notify'
import { ADJUSTABLE_STATUSES, MAX_ADJUSTED_CENTS, adjustPricing } from './prep'
import type { PricingSnapshot } from './pricing'
import type { BookingEmailFacts, StatusEmailKind } from './emails'
import type { Business } from '@/lib/businesses/model'

const saveRulesSchema = z.object({ businessId: z.string().uuid(), rules: bookingRulesSchema })

/** Settings → Booking rules: merged into businesses.booking_settings, keeping what the tab doesn't edit. */
export async function saveBookingRules(input: unknown) {
  return runAction(async () => {
    const { businessId, rules } = parseInput(saveRulesSchema, input)
    const ctx = await requireBusinessAccess(businessId, 'settings:write')
    const before = ctx.business.bookingSettings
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
  /** The status the dashboard showed; the change applies only if it is still that */
  expectedStatus: z.enum(BOOKING_STATUSES),
  message: z.string().trim().max(500).nullable().default(null),
})

/**
 * Bookings and Orders → confirm, decline, cancel, mark ready, complete, no-show, reopen, deposit received. Planned from
 * the row as it is now, swapped in the database only if nobody changed it meanwhile, then the
 * customer gets the matching email.
 */
export async function transitionBooking(input: unknown) {
  return runAction<{ status: BookingStatus; emailed: boolean }>(async () => {
    const { businessId, bookingId, action, expectedStatus, message } = parseInput(transitionSchema, input)
    const permission = action === 'deposit_received' ? 'bookings:manage' : (TRANSITIONS[action].permission ?? 'bookings:manage')
    const ctx = await requireBusinessAccess(businessId, permission)
    const booking = await getBooking(ctx.db, businessId, bookingId)
    if (!booking) throw new ActionError('not_found')
    if (booking.status !== expectedStatus) throw new ActionError('conflict')
    const planned = planOwnerAction({ status: booking.status, type: booking.type, payment: booking.payment }, action)
    if (!planned.ok) throw new ActionError('conflict')
    const { plan } = planned
    // An estimate is confirmed with its final price (adjustOrderPrice), never as it stands
    if (booking.isEstimate && booking.type === 'preorder' && plan.to === 'confirmed') throw new ActionError('conflict')

    const audit = auditEntry({ actor: 'owner', actorId: ctx.user.id, action: action === 'deposit_received' ? 'payment_received' : action, from: booking.status, to: plan.to, note: message })
    // Server-only function (migration 20261213000400): the checks above are what authorize it
    const { error } = await createAdminClient().rpc('transition_booking', {
      p_booking_id: bookingId,
      p_expected_status: expectedStatus,
      p_to_status: plan.to,
      p_audit: audit as unknown as Json,
      ...(plan.payment ? { p_payment: plan.payment as unknown as Json } : {}),
    })
    if (error) {
      if (error.message.includes('WRONG_STATUS')) throw new ActionError('conflict')
      if (error.message.includes('SLOT_TAKEN')) throw new ActionError('slot_taken')
      // Reopening an order into a pickup window that has filled up since
      if (error.message.includes('WINDOW_FULL')) throw new ActionError('window_full')
      if (error.code === 'P0002') throw new ActionError('not_found')
      throw new Error(`transition booking: ${error.message}`)
    }

    let emailed = false
    if (plan.email) {
      emailed = await notifyStatusChange({
        business: ctx.business,
        bookingId,
        // The audit entry just appended is number audit.length + 1
        transition: booking.audit.length + 1,
        kind: plan.email,
        message,
        facts: statusFacts(ctx.business, booking, plan.to, plan.payment ?? booking.payment),
      })
    }
    await recordActivity(businessId, actorOf(ctx), `booking.${action}`, { booking: booking.reference, from: booking.status, to: plan.to, emailed })
    expireBusiness(businessId)
    return { status: plan.to, emailed }
  })
}

/** What a status email says about a booking or order (the manage link is only in the first email). */
function statusFacts(business: Business, booking: DashboardBooking, status: BookingStatus, payment: PaymentSnapshot, pricing?: { totalCents: number; isEstimate: boolean; adjustment: PricingSnapshot['adjustment'] | null }): Omit<BookingEmailFacts, 'platformName'> {
  const price = pricing ?? booking
  return {
    business: { name: business.name, phone: business.contact.phone, timezone: business.timezone },
    customer: booking.customer,
    reference: booking.reference,
    status,
    startsAt: booking.startsAt,
    serviceName: booking.serviceName,
    options: booking.options,
    staffName: null,
    totalCents: price.totalCents,
    isEstimate: price.isEstimate,
    deposit: depositFacts(business.bookingSettings, payment),
    notes: null,
    answers: [],
    manageUrl: null,
    ...(booking.type === 'preorder'
      ? { order: { lines: booking.lines.map((l) => ({ name: l.name, quantity: l.quantity, options: l.options })), endsAt: booking.endsAt, finalPrice: price.adjustment ? { note: price.adjustment.note } : null } }
      : {}),
  }
}

const adjustSchema = z.object({
  businessId: z.string().uuid(),
  bookingId: z.string().uuid(),
  expectedStatus: z.enum(BOOKING_STATUSES),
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
export async function adjustOrderPrice(input: unknown) {
  return runAction<{ status: BookingStatus; emailed: boolean }>(async () => {
    const { businessId, bookingId, expectedStatus, finalCents, note, message, confirm } = parseInput(adjustSchema, input)
    const ctx = await requireBusinessAccess(businessId, 'bookings:manage')
    const booking = await getBooking(ctx.db, businessId, bookingId)
    if (!booking || booking.type !== 'preorder') throw new ActionError('not_found')
    if (booking.status !== expectedStatus || !ADJUSTABLE_STATUSES.includes(booking.status)) throw new ActionError('conflict')
    if (confirm && booking.status !== 'pending') throw new ActionError('conflict')

    const admin = createAdminClient()
    const { data: row } = await admin.from('bookings').select('pricing_snapshot').eq('id', bookingId).eq('business_id', businessId).single()
    const before = row?.pricing_snapshot as unknown as PricingSnapshot
    const next = adjustPricing(before, booking.payment, finalCents, note || null, ctx.business.bookingSettings.deposit)
    const priceAudit = auditEntry({ actor: 'owner', actorId: ctx.user.id, action: 'price_adjusted', from: booking.status, to: booking.status, note: note || null })
    const { error } = await admin.rpc('adjust_booking_price', {
      p_booking_id: bookingId,
      p_expected_status: booking.status,
      p_pricing: next.pricing as unknown as Json,
      p_payment: next.payment as unknown as Json,
      p_adjust_cents: finalCents - (before.adjustment?.fromCents ?? before.totalCents),
      p_note: note || '',
      p_audit: priceAudit as unknown as Json,
    })
    if (error) {
      if (error.message.includes('WRONG_STATUS')) throw new ActionError('conflict')
      if (error.code === 'P0002') throw new ActionError('not_found')
      throw new Error(`adjust price: ${error.message}`)
    }
    let status = booking.status
    let transitions = 1
    if (confirm) {
      const audit = auditEntry({ actor: 'owner', actorId: ctx.user.id, action: 'confirm', from: 'pending', to: 'confirmed', note: message })
      const { error: confirmError } = await admin.rpc('transition_booking', {
        p_booking_id: bookingId,
        p_expected_status: 'pending',
        p_to_status: 'confirmed',
        p_audit: audit as unknown as Json,
      })
      if (confirmError) {
        // The price is saved; the order stays pending for another try
        if (confirmError.message.includes('WRONG_STATUS')) throw new ActionError('conflict')
        if (confirmError.message.includes('WINDOW_FULL')) throw new ActionError('window_full')
        throw new Error(`confirm order: ${confirmError.message}`)
      }
      status = 'confirmed'
      transitions = 2
    }

    const kind: StatusEmailKind = confirm ? 'confirmed' : 'updated'
    // Before confirming, a pending order's price change waits for the confirmation email
    const emailed = confirm || status !== 'pending'
      ? await notifyStatusChange({
          business: ctx.business,
          bookingId,
          transition: booking.audit.length + transitions,
          kind,
          message,
          facts: statusFacts(ctx.business, booking, status, next.payment, next.pricing.adjustment ? { totalCents: finalCents, isEstimate: false, adjustment: next.pricing.adjustment } : undefined),
        })
      : false
    await recordActivity(businessId, actorOf(ctx), 'booking.price_adjusted', { booking: booking.reference, from: before.totalCents, to: finalCents, confirmed: confirm, emailed })
    expireBusiness(businessId)
    return { status, emailed }
  })
}

/** Deposit lines for status emails: still owed by manual methods, or nothing once received. */
function depositFacts(settings: BookingSettings, payment: PaymentSnapshot) {
  const owed = payment.depositCents > 0 && payment.depositStatus === 'awaiting'
  const methods = enabledManualMethods(settings).map((method) => ({ method, handle: settings.payments[method].handle, instructions: settings.payments[method].instructions }))
  return { cents: owed ? payment.depositCents : 0, collection: owed ? (methods.length ? ('manual' as const) : ('later' as const)) : ('none' as const), methods: owed ? methods : [] }
}
