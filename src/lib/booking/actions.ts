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
import { getBooking } from './dashboard'
import { notifyStatusChange } from './notify'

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
 * Bookings → confirm, decline, cancel, complete, no-show, reopen, deposit received. Planned from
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
    const planned = planOwnerAction({ status: booking.status, type: 'appointment', payment: booking.payment }, action)
    if (!planned.ok) throw new ActionError('conflict')
    const { plan } = planned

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
        facts: {
          business: { name: ctx.business.name, phone: ctx.business.contact.phone, timezone: ctx.business.timezone },
          customer: booking.customer,
          reference: booking.reference,
          status: plan.to,
          startsAt: booking.startsAt,
          serviceName: booking.serviceName,
          options: booking.options,
          staffName: null,
          totalCents: booking.totalCents,
          isEstimate: booking.isEstimate,
          deposit: depositFacts(ctx.business.bookingSettings, plan.payment ?? booking.payment),
          notes: null,
          answers: [],
          // The raw manage link exists only in the first email; later emails don't repeat it
          manageUrl: null,
        },
      })
    }
    await recordActivity(businessId, actorOf(ctx), `booking.${action}`, { booking: booking.reference, from: booking.status, to: plan.to, emailed })
    expireBusiness(businessId)
    return { status: plan.to, emailed }
  })
}

/** Deposit lines for status emails: still owed by manual methods, or nothing once received. */
function depositFacts(settings: BookingSettings, payment: PaymentSnapshot) {
  const owed = payment.depositCents > 0 && payment.depositStatus === 'awaiting'
  const methods = enabledManualMethods(settings).map((method) => ({ method, handle: settings.payments[method].handle, instructions: settings.payments[method].instructions }))
  return { cents: owed ? payment.depositCents : 0, collection: owed ? (methods.length ? ('manual' as const) : ('later' as const)) : ('none' as const), methods: owed ? methods : [] }
}
