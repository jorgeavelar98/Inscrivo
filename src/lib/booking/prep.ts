/**
 * Orders for the kitchen and the price a business sets on an estimate. Pure and tested
 * (prep.test.ts): the dashboard's prep sheet and final-price dialog, and the server action that
 * saves the price, use the same functions.
 */
import { depositFor, type PricingSnapshot } from './pricing'
import type { BookingStatus, PaymentSnapshot } from './status'
import type { DepositRule } from './settings'

/** One order line as stored (new orders and Preordy imports differ slightly; this reads both). */
export interface SnapshotLine {
  itemId: string | null
  name: string
  quantity: number
  options: string[]
  notes: string | null
  lineTotalCents: number | null
}

/**
 * Reads bookings.items_snapshot. Options may be labels (appointments, new orders) or objects with
 * a label (imported Preordy orders); quantity defaults to 1.
 */
export function readSnapshotLines(value: unknown): SnapshotLine[] {
  if (!Array.isArray(value)) return []
  return value.flatMap((raw) => {
    if (!raw || typeof raw !== 'object') return []
    const l = raw as Record<string, unknown>
    const options = Array.isArray(l.options)
      ? l.options.flatMap((o) => (typeof o === 'string' ? [o] : o && typeof o === 'object' && typeof (o as { label?: unknown }).label === 'string' ? [(o as { label: string }).label] : []))
      : []
    const quantity = typeof l.quantity === 'number' && l.quantity > 0 ? Math.round(l.quantity) : 1
    return [{
      itemId: typeof l.itemId === 'string' ? l.itemId : null,
      name: typeof l.name === 'string' ? l.name : '',
      quantity,
      options,
      notes: typeof l.notes === 'string' && l.notes ? l.notes : null,
      lineTotalCents: typeof l.lineTotalCents === 'number' ? l.lineTotalCents : null,
    }]
  })
}

export interface PrepOrder {
  id: string
  reference: string
  status: BookingStatus
  customerName: string
  windowId: string | null
  startsAt: string | null
  endsAt: string | null
  lines: SnapshotLine[]
}

export interface PrepRow {
  itemId: string | null
  name: string
  options: string[]
  quantity: number
  /** Order references (once each), so the baker can find who wants what */
  references: string[]
  notes: { reference: string; text: string }[]
}

export interface PrepWindow {
  /** null groups orders with no pickup time (old imports) */
  startsAt: string | null
  endsAt: string | null
  orders: number
  rows: PrepRow[]
}

/** Orders that still need making: not declined, canceled, expired or unpaid holds. */
export const PREP_STATUSES: BookingStatus[] = ['pending', 'confirmed', 'ready']

/**
 * Totals per pickup window: the same item with the same options is one row, quantities summed.
 * Windows come in time order; rows by item name, then options.
 */
export function buildPrepSheet(orders: PrepOrder[]): PrepWindow[] {
  const windows = new Map<string, PrepWindow & { byKey: Map<string, PrepRow> }>()
  for (const order of orders) {
    if (!PREP_STATUSES.includes(order.status)) continue
    const wKey = `${order.startsAt ?? ''}|${order.endsAt ?? ''}`
    let w = windows.get(wKey)
    if (!w) {
      w = { startsAt: order.startsAt, endsAt: order.endsAt, orders: 0, rows: [], byKey: new Map() }
      windows.set(wKey, w)
    }
    w.orders++
    for (const line of order.lines) {
      const options = [...line.options].sort((a, b) => a.localeCompare(b))
      const key = `${line.itemId ?? line.name}|${options.join('\u0000')}`
      let row = w.byKey.get(key)
      if (!row) {
        row = { itemId: line.itemId, name: line.name, options, quantity: 0, references: [], notes: [] }
        w.byKey.set(key, row)
      }
      row.quantity += line.quantity
      if (!row.references.includes(order.reference)) row.references.push(order.reference)
      if (line.notes) row.notes.push({ reference: order.reference, text: line.notes })
    }
  }
  return [...windows.values()]
    .sort((a, b) => (a.startsAt ?? '￿').localeCompare(b.startsAt ?? '￿'))
    .map(({ byKey, ...w }) => ({
      ...w,
      rows: [...byKey.values()].sort((a, b) => a.name.localeCompare(b.name) || a.options.join(',').localeCompare(b.options.join(','))),
    }))
}

/** Statuses where the business may still set or change the price (as in Preordy). */
export const ADJUSTABLE_STATUSES: BookingStatus[] = ['pending', 'confirmed', 'ready']

export const MAX_ADJUSTED_CENTS = 100_000_000

/**
 * The business sets the order's final total. Line prices stay as the customer saw them; the
 * total, deposit and balance change, and the estimate becomes final. A deposit already paid stays
 * paid; one still owed is recomputed with the same rule (and starts being owed if the estimate
 * had none, e.g. a percentage of a price-on-request cake).
 */
export function adjustPricing(
  pricing: PricingSnapshot,
  payment: PaymentSnapshot,
  finalCents: number,
  note: string | null,
  fallbackRule: DepositRule,
  now = new Date(),
): { pricing: PricingSnapshot; payment: PaymentSnapshot } {
  const rule = pricing.depositRule ?? fallbackRule
  const settled = payment.depositStatus === 'paid' || payment.depositStatus === 'refunded'
  const depositCents = settled ? payment.depositCents : depositFor(rule, finalCents, false)
  const credited = settled ? payment.paidCents : 0
  return {
    pricing: {
      ...pricing,
      totalCents: finalCents,
      isEstimate: false,
      depositCents,
      balanceCents: Math.max(0, finalCents - Math.max(depositCents, credited)),
      depositRule: rule,
      adjustment: { fromCents: pricing.adjustment?.fromCents ?? pricing.totalCents, toCents: finalCents, note, at: now.toISOString() },
    },
    payment: settled ? payment : { ...payment, depositCents, depositStatus: depositCents > 0 ? 'awaiting' : 'not_required' },
  }
}
