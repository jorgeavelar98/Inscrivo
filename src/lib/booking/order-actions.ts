'use server'

import { randomInt } from 'node:crypto'
import { z } from 'zod'
import { ActionError, parseInput, runAction } from '@/lib/actions'
import { createAdminClient } from '@/lib/supabase/admin'
import { generateToken, hashToken } from '@/lib/tokens'
import type { Json } from '@/lib/db/types'
import { computePickupOptions, ordersUsed, type PickupOption } from '@/lib/availability/pickup'
import { horizonEnd } from '@/lib/availability/appointments'
import { addDays } from '@/lib/time'
import { getLocale } from '@/lib/i18n/server'
import { cardDepositsAvailable } from '@/lib/payments/deposit'
import { getVerifiedBooker, loadBookableBusiness, primaryDomainOf } from './public'
import { toE164 } from './verification'
import { getOrderSetup, getPickupBusy } from './data'
import { bookingReference, type DepositCollection } from './plan'
import { cartSchema, planOrder, problemKey } from './order'
import { auditEntry, type BookingStatus } from './status'
import type { PricingSnapshot } from './pricing'
import type { ManualMethod } from './settings'
import { manageUrl, notifyBookingPlaced } from './notify'
import { emailAnswer } from './emails'
import { upsertCustomer } from './customers'

/**
 * The public pickup-order flow's server actions (tenant host, no member session). Like
 * flow-actions.ts: every input is re-validated, prices come only from the catalog, and the
 * database guarantees window capacity (create_booking). Verification and intake uploads are the
 * appointment flow's (sendBookingCode, verifyBookingCode, createIntakeUpload).
 */

const businessId = z.string().uuid()
const localDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/)
const MAX_RANGE_DAYS = 14

async function requireBusiness(id: string) {
  const business = await loadBookableBusiness(id)
  if (!business) throw new ActionError('not_found')
  return business
}

/** The cart's items must still be orderable; their option and quantity choices don't affect times. */
const pickupSchema = z.object({ businessId, itemIds: z.array(z.string().uuid()).min(1).max(20), from: localDate, to: localDate })

export interface PickupDay {
  date: string
  windows: Omit<PickupOption, 'date'>[]
}

/** Open pickup windows for the cart between two local dates (two weeks at most). */
export async function getPickupOptions(input: unknown) {
  return runAction<{ days: PickupDay[]; lastDay: string }>(async () => {
    const { businessId: bizId, itemIds, from, to } = parseInput(pickupSchema, input)
    const business = await requireBusiness(bizId)
    const tz = business.timezone
    const settings = business.bookingSettings
    const now = new Date()
    const setup = await getOrderSetup(bizId)
    const items = itemIds.map((id) => setup.items.find((i) => i.id === id))
    if (items.some((i) => !i)) throw new ActionError('not_available')
    const end = to > addDays(from, MAX_RANGE_DAYS - 1) ? addDays(from, MAX_RANGE_DAYS - 1) : to
    const busy = await getPickupBusy(bizId, from, end, tz)
    const leadTimeMin = Math.max(settings.preorderLeadTimeMin, ...items.map((i) => i!.leadTimeMin ?? 0))
    let weekdays: number[] | null = null
    for (const i of items) if (i!.availableWeekdays) weekdays = (weekdays ?? i!.availableWeekdays).filter((d) => i!.availableWeekdays!.includes(d))
    const options = computePickupOptions({
      timezone: tz, now, from, to: end, leadTimeMin, maxDaysAhead: settings.preorderMaxDaysAhead,
      windows: setup.windows, closures: busy.closures, used: ordersUsed(busy.orders, now), quantity: 1, weekdays,
    })
    const byDate = new Map<string, PickupDay['windows']>()
    for (const { date, ...w } of options) byDate.set(date, [...(byDate.get(date) ?? []), w])
    return { days: [...byDate].map(([date, windows]) => ({ date, windows })), lastDay: horizonEnd(now, tz, settings.preorderMaxDaysAhead) }
  })
}

const submitSchema = z.object({
  businessId,
  cart: cartSchema,
  windowId: z.string().uuid(),
  date: localDate,
  /** The total the customer saw; a different server total means prices changed meanwhile */
  expectedTotalCents: z.number().int().min(0),
  name: z.string().trim().min(1).max(120),
  phone: z.string().trim().max(40).nullable().default(null),
  notes: z.string().trim().max(1000).nullable().default(null),
  acceptPolicies: z.boolean(),
})

export interface OrderResult {
  reference: string
  manageToken: string
  status: BookingStatus
  startsAt: string
  endsAt: string
  email: string | null
  pricing: PricingSnapshot
  deposit: { cents: number; collection: DepositCollection; methods: { method: ManualMethod; handle: string; instructions: string }[] }
}

/**
 * Places the order. The cart is validated and priced again from the database, the pickup window
 * must still be offered (lead time, weekdays, closures, capacity), and create_booking then holds
 * the window's capacity under concurrency.
 */
export async function submitOrder(input: unknown) {
  return runAction<OrderResult>(async () => {
    const data = parseInput(submitSchema, input)
    const business = await requireBusiness(data.businessId)
    const booker = await getVerifiedBooker(business.id)
    if (!booker) throw new ActionError('unauthenticated')
    const settings = business.bookingSettings
    if (settings.policies.length && !data.acceptPolicies) throw new ActionError('invalid', 'Policies not accepted', { acceptPolicies: ['required'] })

    const setup = await getOrderSetup(business.id)
    const planned = planOrder({ businessId: business.id, items: setup.items, cart: data.cart, settings, cardAvailable: cardDepositsAvailable(business) })
    if (!planned.ok) {
      const unavailable = planned.problems.some((p) => p.field === 'item')
      throw new ActionError(unavailable ? 'not_available' : 'invalid', 'Cart', Object.fromEntries(planned.problems.map((p) => [problemKey(p), [p.code]])))
    }
    const { plan } = planned
    // Never the client's number: a mismatch only tells the customer to look again
    if (plan.pricing.totalCents !== data.expectedTotalCents) throw new ActionError('price_changed')

    const tz = business.timezone
    const now = new Date()
    const busy = await getPickupBusy(business.id, data.date, data.date, tz)
    const offered = (used: Record<string, number>) =>
      computePickupOptions({
        timezone: tz, now, from: data.date, to: data.date, leadTimeMin: plan.leadTimeMin, maxDaysAhead: settings.preorderMaxDaysAhead,
        windows: setup.windows, closures: busy.closures, used, quantity: 1, weekdays: plan.weekdays,
      }).find((o) => o.windowId === data.windowId)
    const option = offered(ordersUsed(busy.orders, now))
    // Offered when nothing is counted: the window exists but is full
    if (!option) throw new ActionError(offered({}) ? 'window_full' : 'not_available')

    const admin = createAdminClient()
    const customerId = await upsertCustomer(admin, business.id, booker, data.name, data.phone)
    const manageToken = generateToken()
    const payload = {
      business_id: business.id,
      type: 'preorder',
      status: plan.status,
      customer_id: customerId,
      item_id: plan.lines[0]?.itemId ?? null,
      pickup_window_id: data.windowId,
      starts_at: option.start,
      ends_at: option.end,
      local_date: data.date,
      quantity: plan.units,
      items_snapshot: plan.lines.map((l) => ({ itemId: l.itemId, name: l.name, quantity: l.quantity, options: l.options.map((o) => o.label), notes: l.notes, unitTotalCents: l.unitTotalCents, lineTotalCents: l.lineTotalCents, priceType: l.priceType })),
      pricing_snapshot: plan.pricing,
      payment_snapshot: plan.payment,
      answers: plan.answers,
      customer_notes: data.notes || null,
      manage_token_hash: hashToken(manageToken),
      policies_accepted_at: settings.policies.length ? now.toISOString() : null,
      audit: [auditEntry({ actor: 'customer', actorId: customerId, action: 'created', to: plan.status }, now)],
    }

    let reference = ''
    let bookingId = ''
    for (let attempt = 0; ; attempt++) {
      reference = bookingReference(() => randomInt(0, 1_000_000) / 1_000_000)
      const { data: id, error } = await admin.rpc('create_booking', { p: { ...payload, reference } as unknown as Json })
      if (!error) {
        bookingId = id as string
        break
      }
      if (error.message.includes('WINDOW_FULL')) throw new ActionError('window_full')
      if (error.message.includes('WINDOW_INVALID')) throw new ActionError('not_available')
      if (error.code === '23505' && error.message.includes('reference') && attempt < 4) continue
      throw new Error(`create order: ${error.message}`)
    }

    const methods = plan.deposit.methods.map((method) => ({ method, handle: settings.payments[method].handle, instructions: settings.payments[method].instructions }))
    const result: OrderResult = {
      reference,
      manageToken,
      status: plan.status,
      startsAt: option.start,
      endsAt: option.end,
      email: booker.channel === 'email' ? booker.destination : null,
      pricing: plan.pricing,
      deposit: { cents: plan.deposit.cents, collection: plan.deposit.collection, methods },
    }
    await notifyBookingPlaced({
      business,
      bookingId,
      customerLocale: await getLocale(),
      facts: {
        business: { name: business.name, phone: business.contact.phone, timezone: tz },
        customer: { name: data.name, email: result.email, phone: booker.channel === 'sms' ? booker.destination : data.phone ? toE164(data.phone) : null },
        reference,
        status: plan.status,
        startsAt: option.start,
        serviceName: plan.lines.map((l) => l.name).join(', '),
        options: [],
        staffName: null,
        totalCents: plan.pricing.totalCents,
        isEstimate: plan.isEstimate,
        deposit: result.deposit,
        notes: data.notes || null,
        answers: plan.answers.map((a) => emailAnswer(a, `${plan.lines[a.line ?? 0]?.name ?? ''} · ${a.label}`)),
        manageUrl: manageUrl(business, manageToken, await primaryDomainOf(business.id)),
        order: { lines: plan.lines.map((l) => ({ name: l.name, quantity: l.quantity, options: l.options.map((o) => o.label) })), endsAt: option.end },
      },
    })
    return result
  })
}
