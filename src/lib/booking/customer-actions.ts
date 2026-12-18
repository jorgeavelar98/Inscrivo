'use server'

import { z } from 'zod'
import { ActionError, parseInput, runAction, type ErrorCode } from '@/lib/actions'
import { recordActivity } from '@/lib/activity'
import { expireBusiness } from '@/lib/cache'
import { followUp } from '@/lib/follow-up'
import { createAdminClient } from '@/lib/supabase/admin'
import { issueRefund } from '@/lib/payments/checkout'
import { refundTargetIn } from '@/lib/payments/owner-refund'
import { refundOutcome, type RefundOutcome } from '@/lib/payments/refunds'
import { getStripe } from '@/lib/payments/stripe'
import { addDays } from '@/lib/time'
import { changeBookingStatus, changeBookingTime } from './change'
import { customerBookingId, customerKeySchema, customerRow, customerRules } from './customer'
import { bookingEmailJob, sendBookingEmails } from './email-jobs'
import { planCustomerAction, type CustomerRefusal } from './manage'
import { CUSTOMER_ACCESS_ERRORS } from './customer-access'
import { loadCustomerBusiness, loadManagedBooking } from './public'
import { auditEntry } from './status'
import { loadMoveSetup, moveTimes, pickMove } from './move'
import type { DayAvailability } from './flow-actions'

/**
 * What a customer changes on their own booking (tenant host, no member session): the key is the
 * manage link's token, or their sign-in on /account for a booking that is theirs. Everything is
 * planned again here on the booking as it is now (planCustomerAction), and must match what the
 * page showed: the version, and the refund it promised.
 */

const REFUSALS: Record<CustomerRefusal, ErrorCode> = {
  outside_window: 'outside_window',
  // The page only offers what the plan allowed: anything else means the booking moved on
  not_allowed: 'changed',
  reschedule_off: 'changed',
  orders_cancel_only: 'changed',
  started: 'changed',
  // Not "the booking moved on": the business itself doesn't let customers do this now, and no
  // refresh will change that
  ...CUSTOMER_ACCESS_ERRORS,
}

const cancelInput = z.object({
  businessId: z.string().uuid(),
  key: customerKeySchema,
  /** The booking the customer saw: refused with `changed` if anything happened since */
  expectedVersion: z.number().int(),
  /** The refund the page promised: refused with `changed` if the rules now give another */
  refundCents: z.number().int().min(0),
})

async function resolve(businessId: string, key: z.infer<typeof customerKeySchema>) {
  // The booking already exists: what the business's lock or plan refuses its customers is decided
  // per action (customerRules → planCustomerAction), so a customer can still cancel and be refunded
  const business = await loadCustomerBusiness(businessId)
  if (!business) throw new ActionError('not_found')
  const bookingId = await customerBookingId(business, key)
  const booking = bookingId ? await loadManagedBooking(business.id, bookingId) : null
  if (!booking) throw new ActionError('not_found')
  return { business, booking }
}

/**
 * The customer cancels their booking or order, or withdraws a request the business hasn't
 * answered. The card refund their business's rules give goes back at once; a deposit paid by hand
 * stays the business's to return. A refund Stripe refuses leaves the booking canceled, and the
 * business is told to refund it from the booking.
 */
export async function cancelMyBooking(raw: unknown) {
  return runAction<{ refund: RefundOutcome | null }>(async () => {
    const { businessId, key, expectedVersion, refundCents } = parseInput(cancelInput, raw)
    const { business, booking } = await resolve(businessId, key)
    if (booking.version !== expectedVersion) throw new ActionError('changed')
    const planned = planCustomerAction(customerRow(booking), 'cancel', customerRules(business))
    if (!planned.ok) throw new ActionError(REFUSALS[planned.reason])
    const { plan } = planned
    if (plan.refundCents !== refundCents) throw new ActionError('changed')

    // The card deposit is found before the change, so a refund the plan gives always has its target
    const target = plan.refundCents > 0 ? await refundTargetIn(createAdminClient(), business.id, booking.id) : null
    if (plan.refundCents > 0 && (!target || target.card.refundableCents < plan.refundCents)) throw new ActionError('changed')

    const audit = auditEntry({ actor: 'customer', actorId: booking.customerId, action: 'cancel', from: booking.status, to: 'canceled', note: plan.withdraw ? 'withdrawn' : plan.late ? 'late' : null })
    const changed = await changeBookingStatus(business, { bookingId: booking.id, expectedStatus: booking.status, expectedVersion, to: 'canceled', audit })
    if (!changed.ok) throw new ActionError(changed.refusal)

    // Money first: the refund the business's rules give, right after the change
    let refund: RefundOutcome | null = null
    const handle = getStripe()
    if (target && handle) {
      try {
        refund = refundOutcome(
          await issueRefund(handle, {
            accountId: target.accountId,
            paymentId: target.card.depositId,
            intentId: target.intentId,
            amountCents: plan.refundCents,
            actor: 'customer',
            actorId: booking.customerId,
            note: plan.withdraw ? 'customer_withdrew' : 'customer_canceled',
          }),
        )
      } catch (error) {
        console.error('[booking] refund after customer cancel failed:', error instanceof Error ? error.message : error)
        refund = 'refund_failed'
      }
    } else if (plan.refundCents > 0) {
      refund = 'refund_failed'
    }

    // Follow-ups, none of which can fail the cancel
    const keptCardCents = Math.max((booking.card?.refundableCents ?? 0) - plan.refundCents, 0)
    const params = { withdraw: plan.withdraw, late: plan.late, refundCents: plan.refundCents, refund, keptCardCents, keptByHandCents: plan.keptByHandCents }
    // The audit entry just appended is number auditLength + 1: one email of each per cancel
    const occurrence = booking.auditLength + 1
    const jobs = [
      bookingEmailJob(business.id, booking.id, 'customer_canceled_self', { occurrence, params }),
      bookingEmailJob(business.id, booking.id, 'owner_customer_canceled', { occurrence, params }),
    ]
    await followUp('customer cancel emails', () => sendBookingEmails(jobs, 'token' in key ? { token: key.token } : undefined), null)
    await recordActivity(business.id, { userId: null, email: null, via: 'customer' }, plan.withdraw ? 'booking.customer_withdraw' : 'booking.customer_cancel', {
      booking: booking.reference,
      from: booking.status,
      ...(plan.late ? { late: true } : {}),
      ...(refund ? { refund, refund_cents: plan.refundCents } : {}),
    })
    expireBusiness(business.id)
    return { refund }
  })
}

/** A week at a time, like /book */
const MAX_WINDOW_DAYS = 14
const localDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/)

const timesInput = z.object({
  businessId: z.string().uuid(),
  key: customerKeySchema,
  /** With anyone who offers the service, instead of the booking's own provider */
  anyone: z.boolean().default(false),
  from: localDate,
  to: localDate,
})

/** Where the customer can move their appointment, between two local dates (two weeks at most). */
export async function getMoveTimes(raw: unknown) {
  return runAction<{ days: DayAvailability[] }>(async () => {
    const { businessId, key, anyone, from, to } = parseInput(timesInput, raw)
    const { business, booking } = await resolve(businessId, key)
    const planned = planCustomerAction(customerRow(booking), 'reschedule', customerRules(business))
    if (!planned.ok) throw new ActionError(REFUSALS[planned.reason])
    const setup = await loadMoveSetup(business, booking.id)
    if (!setup) throw new ActionError('not_found')
    const end = to > addDays(from, MAX_WINDOW_DAYS - 1) ? addDays(from, MAX_WINDOW_DAYS - 1) : to
    const { days } = await moveTimes(business, setup, { from, to: end, anyone })
    // Its own time isn't a move
    const own = new Date(booking.startsAt).toISOString()
    return { days: days.map((d) => ({ date: d.date, times: d.slots.filter((s) => s.start !== own).map((s) => ({ start: s.start, staffIds: s.staffIds })) })) }
  })
}

const moveInput = z.object({
  businessId: z.string().uuid(),
  key: customerKeySchema,
  expectedVersion: z.number().int(),
  anyone: z.boolean().default(false),
  start: z.string().datetime({ offset: true }),
})

/**
 * The customer moves their appointment to another open time: same service, length, price,
 * status and deposit. The time is checked against the times as they are now, and the database
 * refuses a time someone else took meanwhile (`slot_taken`) or a booking that changed (`changed`).
 */
export async function rescheduleMyBooking(raw: unknown) {
  return runAction<{ startsAt: string }>(async () => {
    const { businessId, key, expectedVersion, anyone, start } = parseInput(moveInput, raw)
    const { business, booking } = await resolve(businessId, key)
    if (booking.version !== expectedVersion) throw new ActionError('changed')
    const planned = planCustomerAction(customerRow(booking), 'reschedule', customerRules(business))
    if (!planned.ok) throw new ActionError(REFUSALS[planned.reason])
    const setup = await loadMoveSetup(business, booking.id)
    if (!setup) throw new ActionError('not_found')
    if (new Date(start).getTime() === new Date(booking.startsAt).getTime()) throw new ActionError('invalid')
    const to = await pickMove(business, setup, { start, anyone })
    if (!to) throw new ActionError('slot_taken')

    const audit = auditEntry({ actor: 'customer', actorId: booking.customerId, action: 'rescheduled', from: booking.status, to: booking.status, from_starts_at: booking.startsAt, to_starts_at: to.startsAt })
    const moved = await changeBookingTime(business, {
      bookingId: booking.id,
      expectedVersion,
      staffId: to.staffId,
      startsAt: to.startsAt,
      endsAt: to.endsAt,
      localDate: to.localDate,
      bufferAfterMin: setup.booking.bufferAfterMin,
      audit,
    })
    if (!moved.ok) throw new ActionError(moved.refusal)

    // Follow-ups, none of which can fail the move
    const params = { fromStartsAt: booking.startsAt, startsAt: to.startsAt }
    const occurrence = booking.auditLength + 1
    const jobs = [
      bookingEmailJob(business.id, booking.id, 'customer_rescheduled', { occurrence, params }),
      bookingEmailJob(business.id, booking.id, 'owner_customer_rescheduled', { occurrence, params }),
    ]
    await followUp('customer reschedule emails', () => sendBookingEmails(jobs, 'token' in key ? { token: key.token } : undefined), null)
    await recordActivity(business.id, { userId: null, email: null, via: 'customer' }, 'booking.customer_reschedule', { booking: booking.reference, from: booking.startsAt, to: to.startsAt })
    expireBusiness(business.id)
    return { startsAt: to.startsAt }
  })
}
