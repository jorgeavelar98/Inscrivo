/**
 * What a calendar feed (/api/calendar/<token>.ics) shows (pure, tested in feed.test.ts). A feed
 * URL ends up in calendar apps and their servers, so it carries only what the business needs to
 * see its day: the service and the customer's name. No email, phone, notes or answers: those
 * stay behind the dashboard link in each event.
 *
 * - The business's feed has every booking and order; a staff member's only their bookings.
 * - A request not answered yet is TENTATIVE. Canceled, declined and expired bookings, and
 *   bookings still held for their payment, are left out, so a calendar drops them on its next
 *   refresh.
 * - Each event's UID never changes and its SEQUENCE is the booking's version, so a moved booking
 *   moves in the calendar.
 */
import type { IcsEvent } from '@/lib/ics'
import type { BookingStatus, BookingType } from '@/lib/booking/status'

export interface FeedRow {
  id: string
  type: BookingType
  status: BookingStatus
  reference: string
  startsAt: string
  endsAt: string
  version: number
  updatedAt: string
  customerName: string | null
  staffName: string | null
  /** The items, as "2 × Cupcakes (Vanilla)" or "Gel manicure (Long, Art)" */
  lines: { name: string; quantity: number; options: string[] }[]
}

export interface FeedLabels {
  /** The summary of an order: "Pickup · {name}" */
  pickup: string
  /** Before a request's summary: "Requested" */
  requested: string
  /** "With {name}" */
  with: string
}

export interface FeedOptions {
  /** A staff member's own feed doesn't repeat their name; the business's names who does it when it has several people */
  scope: 'business' | 'staff'
  staffCount: number
  labels: FeedLabels
  uidDomain: string
  dashboardUrl: (row: FeedRow) => string
}

export const FEED_STATUSES: readonly BookingStatus[] = ['pending', 'confirmed', 'ready', 'completed', 'no_show']
/** How far back and ahead a feed reaches */
export const FEED_DAYS_BACK = 30
export const FEED_DAYS_AHEAD = 365

function lineText(l: FeedRow['lines'][number]): string {
  const name = l.quantity > 1 ? `${l.quantity} × ${l.name}` : l.name
  return l.options.length ? `${name} (${l.options.join(', ')})` : name
}

const fill = (template: string, value: string) => template.replace('{name}', value)

export function feedEvents(rows: readonly FeedRow[], opts: FeedOptions): IcsEvent[] {
  return rows
    .filter((r) => FEED_STATUSES.includes(r.status))
    .map((r) => {
      const who = r.customerName?.trim() || r.reference
      const what = r.type === 'preorder' ? fill(opts.labels.pickup, who) : `${r.lines[0]?.name ?? ''} · ${who}`
      const summary = r.status === 'pending' ? `${opts.labels.requested}: ${what}` : what
      const withStaff = opts.scope === 'business' && opts.staffCount > 1 && r.staffName && r.type === 'appointment' ? fill(opts.labels.with, r.staffName) : null
      return {
        uid: `${r.id}@${opts.uidDomain}`,
        start: new Date(r.startsAt),
        end: new Date(r.endsAt),
        summary,
        description: [...r.lines.map(lineText), withStaff, r.reference].filter(Boolean).join('\n'),
        url: opts.dashboardUrl(r),
        status: r.status === 'pending' ? 'TENTATIVE' : 'CONFIRMED',
        updatedAt: new Date(r.updatedAt),
        sequence: r.version,
      } satisfies IcsEvent
    })
}
