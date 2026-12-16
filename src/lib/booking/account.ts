import 'server-only'
import { createAdminClient } from '@/lib/supabase/admin'
import { readSnapshotLines } from './prep'
import type { AccountRow } from './account-list'
import type { PricingSnapshot } from './pricing'
import type { BookingStatus, PaymentSnapshot } from './status'

/** How many bookings /account lists: a customer's history at one business stays well under it */
const LIMIT = 100

/** A customer's bookings and orders at one business, for /account (always by business and customer). */
export async function customerAccountRows(businessId: string, customerId: string): Promise<AccountRow[]> {
  const { data, error } = await createAdminClient()
    .from('bookings')
    .select('id, type, reference, status, starts_at, ends_at, items_snapshot, pricing_snapshot, payment_snapshot')
    .eq('business_id', businessId)
    .eq('customer_id', customerId)
    .in('type', ['appointment', 'preorder'])
    .order('starts_at', { ascending: false })
    .limit(LIMIT)
  if (error) throw new Error(`load customer bookings: ${error.message}`)
  return (data ?? []).flatMap((r) => {
    if (!r.starts_at || !r.ends_at) return []
    const lines = readSnapshotLines(r.items_snapshot)
    const title = r.type === 'preorder' ? lines.map((l) => `${l.quantity} × ${l.name}`).join(', ') : lines[0]?.name ?? ''
    return [{
      id: r.id,
      type: r.type as AccountRow['type'],
      reference: r.reference,
      status: r.status as BookingStatus,
      startsAt: r.starts_at,
      endsAt: r.ends_at,
      title,
      payment: r.payment_snapshot as unknown as PaymentSnapshot | null,
      isEstimate: Boolean((r.pricing_snapshot as unknown as PricingSnapshot | null)?.isEstimate),
    }]
  })
}
