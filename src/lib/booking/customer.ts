import 'server-only'
import { z } from 'zod'
import { createAdminClient } from '@/lib/supabase/admin'
import type { Business } from '@/lib/businesses/model'
import { bookingIdForToken } from './links'
import { findCustomerByBooker, type BookerCustomer } from './customers'
import { getVerifiedBooker, loadManagedBooking, type ManagedBooking } from './public'
import { customerAccess, type CustomerAccessBusiness } from './customer-access'
import { CUSTOMER_ACTIONS, type CustomerRow, type CustomerRules } from './manage'

/**
 * How a customer reaches their own booking, to see it or change it: its manage link (the token
 * from their emails, no sign-in needed), or signed in on this business's site (/account) for a
 * booking that is theirs. Both only within the business whose site it is.
 */
export type CustomerKey = { token: string } | { reference: string }

export const customerKeySchema = z.union([
  z.object({ token: z.string().min(1).max(64) }),
  z.object({ reference: z.string().trim().toUpperCase().regex(/^[A-Z0-9-]{3,20}$/) }),
])

/** The customer signed in on this device for this business (the booking flow's code), if any. */
export async function signedInCustomer(businessId: string): Promise<BookerCustomer | null> {
  const booker = await getVerifiedBooker(businessId)
  return booker ? findCustomerByBooker(createAdminClient(), businessId, booker) : null
}

/** The booking a customer may open with this key, or null (wrong link, not theirs, another business). */
export async function customerBookingId(business: Pick<Business, 'id'>, key: CustomerKey): Promise<string | null> {
  if ('token' in key) return bookingIdForToken(business.id, key.token)
  const customer = await signedInCustomer(business.id)
  if (!customer) return null
  const { data, error } = await createAdminClient()
    .from('bookings')
    .select('id')
    .eq('business_id', business.id)
    .eq('customer_id', customer.id)
    .eq('reference', key.reference)
    .maybeSingle()
  if (error) throw new Error(`find booking: ${error.message}`)
  return data?.id ?? null
}

/** The signed-in customer's booking by its code (/account/<reference>), or null when it isn't theirs */
export async function accountBooking(business: Pick<Business, 'id'>, reference: string): Promise<ManagedBooking | null> {
  const parsed = customerKeySchema.safeParse({ reference })
  if (!parsed.success || !('reference' in parsed.data)) return null
  const id = await customerBookingId(business, parsed.data)
  return id ? loadManagedBooking(business.id, id) : null
}

/** The rules' view of the customer's booking (planCustomerAction) */
export function customerRow(b: Pick<ManagedBooking, 'status' | 'type' | 'startsAt' | 'payment' | 'card'>): CustomerRow {
  return {
    status: b.status,
    type: b.type,
    startsAt: b.startsAt,
    payment: b.payment,
    card: b.card ? { paidCents: b.card.paidCents, refundedCents: b.card.refundedCents, refundableCents: b.card.refundableCents } : null,
  }
}

/**
 * The rules a customer's own change is planned against: the business's booking settings, and what
 * the business lets its customers do at all right now (`customerAccess`, its lock and its plan).
 * The one place both are read, so the manage page, the reschedule pages, the emails that offer the
 * links and the server actions can't disagree about either.
 */
export function customerRules(business: Pick<Business, 'bookingSettings'> & CustomerAccessBusiness): CustomerRules {
  const { cancellationWindowHours, lateCancel, requestWithdraw, allowCustomerReschedule, depositRefund } = business.bookingSettings
  const access = Object.fromEntries(CUSTOMER_ACTIONS.map((a) => [a, customerAccess(business, a)])) as CustomerRules['access']
  return { cancellationWindowHours, lateCancel, requestWithdraw, allowCustomerReschedule, depositRefund, access }
}
