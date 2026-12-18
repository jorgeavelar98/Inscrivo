/**
 * Payments → History: the business's card payments and refunds in this deployment's Stripe mode,
 * newest first. Reads through the member's client (RLS: members of the business can read).
 */
import type { Db } from '@/lib/supabase/types'

export const HISTORY_FILTERS = ['all', 'deposits', 'refunds', 'disputes'] as const
export type HistoryFilter = (typeof HISTORY_FILTERS)[number]

const LIMIT = 200

export interface HistoryEntry {
  id: string
  kind: 'deposit' | 'refund'
  /** pending | succeeded | failed | canceled | refunded (a deposit refunded in full) */
  status: string
  amountCents: number
  refundedCents: number
  /** What the platform kept of a deposit (0: no fee), and how much of that Stripe has given back with refunds */
  feeCents: number
  feeReturnedCents: number
  disputeStatus: string | null
  /** Set when the money couldn't be applied to the booking (and was refunded) */
  unappliedReason: string | null
  /** Who made a refund: owner, operator, system (automatic), stripe (in the Stripe dashboard) */
  actor: string | null
  note: string | null
  createdAt: string
  booking: { id: string; reference: string; type: 'appointment' | 'preorder'; customerName: string } | null
}

type Row = {
  id: string
  kind: string
  status: string
  amount_cents: number
  refunded_cents: number
  application_fee_cents: number
  application_fee_refunded_cents: number
  dispute_status: string | null
  unapplied_reason: string | null
  actor: string | null
  note: string | null
  created_at: string
  bookings: { id: string; reference: string; type: string; customers: { name: string } | null } | null
}

export async function listPaymentHistory(db: Db, businessId: string, livemode: boolean, filter: HistoryFilter): Promise<HistoryEntry[]> {
  let query = db
    .from('payments')
    .select('id, kind, status, amount_cents, refunded_cents, application_fee_cents, application_fee_refunded_cents, dispute_status, unapplied_reason, actor, note, created_at, bookings(id, reference, type, customers(name))')
    .eq('business_id', businessId)
    .eq('livemode', livemode)
    .eq('method', 'card')
  if (filter === 'deposits') query = query.eq('kind', 'deposit').in('status', ['succeeded', 'refunded'])
  else if (filter === 'refunds') query = query.eq('kind', 'refund')
  else if (filter === 'disputes') query = query.not('dispute_status', 'is', null)
  // Checkout sessions nobody paid (canceled or still open) aren't payments yet
  else query = query.or('kind.eq.refund,status.in.(succeeded,refunded)')
  const { data, error } = await query.order('created_at', { ascending: false }).limit(LIMIT)
  if (error) throw new Error(`payment history: ${error.message}`)
  return ((data ?? []) as unknown as Row[]).map(toEntry)
}

export function toEntry(r: Row): HistoryEntry {
  return {
    id: r.id,
    kind: r.kind === 'refund' ? 'refund' : 'deposit',
    status: r.status,
    amountCents: r.amount_cents,
    refundedCents: r.refunded_cents,
    feeCents: r.kind === 'refund' ? 0 : r.application_fee_cents,
    feeReturnedCents: r.kind === 'refund' ? 0 : r.application_fee_refunded_cents,
    disputeStatus: r.dispute_status,
    unappliedReason: r.unapplied_reason,
    actor: r.actor,
    note: r.note,
    createdAt: r.created_at,
    booking: r.bookings
      ? { id: r.bookings.id, reference: r.bookings.reference, type: r.bookings.type === 'preorder' ? 'preorder' : 'appointment', customerName: r.bookings.customers?.name ?? '' }
      : null,
  }
}

export type HistoryTone = 'success' | 'warning' | 'neutral' | 'danger' | 'info'
export type HistoryLabel = 'paid' | 'refund' | 'refund_pending' | 'refund_failed' | 'refunded' | 'partly_refunded' | 'disputed' | 'dispute_won' | 'dispute_lost' | 'returned'

/** The badge one history line shows (pure, tested). */
export function historyLabel(e: Pick<HistoryEntry, 'kind' | 'status' | 'amountCents' | 'refundedCents' | 'disputeStatus' | 'unappliedReason'>): { key: HistoryLabel; tone: HistoryTone } {
  if (e.kind === 'refund') {
    if (e.status === 'succeeded') return { key: 'refund', tone: 'neutral' }
    if (e.status === 'pending') return { key: 'refund_pending', tone: 'info' }
    return { key: 'refund_failed', tone: 'danger' }
  }
  if (e.disputeStatus === 'won') return { key: 'dispute_won', tone: 'success' }
  if (e.disputeStatus === 'lost') return { key: 'dispute_lost', tone: 'danger' }
  if (e.disputeStatus) return { key: 'disputed', tone: 'danger' }
  // Money that arrived too late or twice goes back: returned once all of it has
  if (e.unappliedReason) return e.refundedCents >= e.amountCents ? { key: 'returned', tone: 'warning' } : { key: 'refund_pending', tone: 'info' }
  if (e.refundedCents >= e.amountCents) return { key: 'refunded', tone: 'neutral' }
  if (e.refundedCents > 0) return { key: 'partly_refunded', tone: 'info' }
  return { key: 'paid', tone: 'success' }
}
