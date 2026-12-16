import { cardPayable } from '@/lib/payments/owed'
import { ACTIVE_STATUSES, type BookingStatus, type PaymentSnapshot } from './status'

/**
 * A signed-in customer's bookings and orders at one business (/account), split for the page:
 * what's coming up (soonest first) and what's past or closed (latest first). Holds that ran out
 * are left out: the customer never finished booking them.
 */

export interface AccountRow {
  id: string
  type: 'appointment' | 'preorder'
  reference: string
  status: BookingStatus
  startsAt: string
  endsAt: string
  /** The service, or the order's items ("2 × Cupcakes, Cake") */
  title: string
  payment: PaymentSnapshot | null
  isEstimate: boolean
}

export interface AccountEntry extends AccountRow {
  /** Card money owed now, by the one card rule; null when nothing can be paid by card */
  payCents: number | null
}

export function accountSections(rows: readonly AccountRow[], takingCards: boolean, now = new Date()): { upcoming: AccountEntry[]; past: AccountEntry[] } {
  const entries = rows
    .filter((r) => r.status !== 'expired')
    .map((r): AccountEntry => ({ ...r, payCents: cardPayable({ status: r.status, payment: r.payment, endsAt: r.endsAt, isEstimate: r.isEstimate }, takingCards, now)?.cents ?? null }))
  const coming = (r: AccountRow) => ACTIVE_STATUSES.includes(r.status) && new Date(r.endsAt).getTime() > now.getTime()
  const time = (r: AccountRow) => new Date(r.startsAt).getTime()
  return {
    upcoming: entries.filter(coming).sort((a, b) => time(a) - time(b)),
    past: entries.filter((r) => !coming(r)).sort((a, b) => time(b) - time(a)),
  }
}
