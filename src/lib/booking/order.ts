/**
 * Pickup preorders (food): the cart's rules as pure functions over catalog rows. The /order page
 * runs them live; the server runs them again from fresh rows right before `create_booking`, never
 * trusting the browser's prices. Tested in order.test.ts.
 *
 * Pickup capacity counts orders, not units (as Preordy did): a dozen cupcakes and one cake each
 * take one place in a window.
 */
import { z } from 'zod'
import type { CatalogItem } from '@/lib/catalog/schema'
import { answersInputSchema, checkAnswers, type AnswerProblem, type AnswerSnapshot, type FileCheck } from './intake'
import { depositFor, priceLine, quantityProblem, validateSelections, type PricedLine, type PricingSnapshot, type SelectionProblem } from './pricing'
import { decideCollection, type BookingPlan, type DepositChoice } from './plan'
import type { BookingSettings, DepositRule } from './settings'

export const MAX_CART_LINES = 20
export const MAX_LINE_QUANTITY = 999

export const cartLineSchema = z.object({
  itemId: z.string().uuid(),
  quantity: z.number().int().min(1).max(MAX_LINE_QUANTITY),
  selections: z.record(z.string().max(40), z.array(z.string().max(40)).max(50)).default({}),
  answers: answersInputSchema.default([]),
  notes: z.string().trim().max(500).nullable().default(null),
})
export const cartSchema = z.array(cartLineSchema).min(1).max(MAX_CART_LINES)
export type CartLine = z.infer<typeof cartLineSchema>

export type OrderItem = Pick<
  CatalogItem,
  | 'id' | 'name' | 'bookingMode' | 'isActive' | 'archivedAt' | 'priceCents' | 'priceType' | 'durationMin' | 'optionGroups'
  | 'customFields' | 'quantityConstraints' | 'availableWeekdays' | 'leadTimeMin' | 'approvalMode' | 'deposit'
>

/** Can this item be ordered for pickup online? */
export function isOrderable(item: Pick<CatalogItem, 'bookingMode' | 'isActive' | 'archivedAt'>): boolean {
  return item.bookingMode === 'preorder' && item.isActive && item.archivedAt === null
}

/** A priced line plus the customer's note for it, as frozen into the booking. */
export interface OrderLine extends PricedLine {
  notes: string | null
}

export type OrderProblem =
  | { line: number; field: 'item'; code: 'unavailable' }
  | { line: number; field: 'quantity'; code: 'too_few' | 'too_many' | 'step' }
  | { line: number; field: 'selections'; groupId: string; code: SelectionProblem['code'] }
  | { line: number; field: 'answers'; fieldId: string; code: AnswerProblem }

/** Problem keys for ActionError field errors: lines.<n>.quantity, lines.<n>.selections.<group>, … */
export function problemKey(p: OrderProblem): string {
  switch (p.field) {
    case 'item':
    case 'quantity':
      return `lines.${p.line}.${p.field}`
    case 'selections':
      return `lines.${p.line}.selections.${p.groupId}`
    case 'answers':
      return `lines.${p.line}.answers.${p.fieldId}`
  }
}

export interface OrderPlan extends BookingPlan {
  lines: OrderLine[]
  answers: AnswerSnapshot[]
  /** Any "from" or price-on-request line: the business sets the final price */
  isEstimate: boolean
  /** Longest lead time across the cart and the business minimum */
  leadTimeMin: number
  /** Weekdays every item can be picked up; null = any */
  weekdays: number[] | null
  /** Total units, for the booking's quantity column (reporting; capacity counts orders) */
  units: number
}

export type OrderPlanResult = { ok: true; plan: OrderPlan } | { ok: false; problems: OrderProblem[] }

export interface PlanOrderInput {
  businessId: string
  /** The business's catalog items (only orderable ones can be ordered) */
  items: OrderItem[]
  cart: CartLine[]
  settings: BookingSettings
  cardAvailable: boolean
  /** The customer's pick when both card and manual are offered */
  choice?: DepositChoice | null
  /** The browser plans before files are uploaded: it accepts picked files (see checkAnswers) */
  fileOk?: FileCheck
}

/** Checks one line against its item; the browser shows the same problems the server refuses. */
export function lineProblems(item: OrderItem | undefined, line: CartLine, index: number, businessId: string, fileOk?: FileCheck): OrderProblem[] {
  if (!item || !isOrderable(item)) return [{ line: index, field: 'item', code: 'unavailable' }]
  const problems: OrderProblem[] = []
  const q = quantityProblem(line.quantity, item.quantityConstraints)
  if (q) problems.push({ line: index, field: 'quantity', code: q })
  for (const s of validateSelections(item.optionGroups, line.selections)) problems.push({ line: index, field: 'selections', groupId: s.groupId, code: s.code })
  const { problems: answerProblems } = checkAnswers(item.customFields, line.answers, businessId, fileOk)
  for (const [fieldId, code] of Object.entries(answerProblems)) problems.push({ line: index, field: 'answers', fieldId, code })
  return problems
}

/**
 * The deposit for the whole cart: the business's rule, escalated by any item that has its own
 * (the largest resulting amount wins, as in Preordy). Returns the rule that produced it.
 */
export function cartDeposit(itemRules: (DepositRule | null)[], businessRule: DepositRule, subtotalCents: number, isQuote: boolean): { cents: number; rule: DepositRule } {
  const candidates = itemRules.some((r) => r === null) || itemRules.length === 0 ? [businessRule] : []
  for (const r of itemRules) if (r) candidates.push(r)
  let best = { cents: depositFor(candidates[0], subtotalCents, isQuote), rule: candidates[0] }
  for (const rule of candidates.slice(1)) {
    const cents = depositFor(rule, subtotalCents, isQuote)
    if (cents > best.cents) best = { cents, rule }
  }
  return best
}

/** Weekdays common to every item (null = any day). */
export function commonWeekdays(lists: (number[] | null)[]): number[] | null {
  let out: number[] | null = null
  for (const list of lists) {
    if (!list) continue
    out = out ? out.filter((d) => list.includes(d)) : [...list].sort()
  }
  return out
}

/** Validates and prices the cart, then decides the order's first status and deposit. */
export function planOrder({ businessId, items, cart, settings, cardAvailable, choice = null, fileOk }: PlanOrderInput): OrderPlanResult {
  const byId = new Map(items.map((i) => [i.id, i]))
  const problems = cart.flatMap((line, index) => lineProblems(byId.get(line.itemId), line, index, businessId, fileOk))
  if (problems.length) return { ok: false, problems }

  const cartItems = cart.map((line) => byId.get(line.itemId)!)
  const lines: OrderLine[] = cart.map((line, index) => ({
    ...priceLine({ item: cartItems[index], selections: line.selections, quantity: line.quantity }),
    durationMin: 0,
    notes: line.notes || null,
  }))
  const answers: AnswerSnapshot[] = cart.flatMap((line, index) =>
    checkAnswers(cartItems[index].customFields, line.answers, businessId, fileOk).snapshot.map((a) => ({ ...a, line: index, itemId: line.itemId })),
  )

  const subtotalCents = lines.reduce((sum, l) => sum + l.lineTotalCents, 0)
  const isQuote = lines.some((l) => l.priceType === 'quote')
  const isEstimate = isQuote || lines.some((l) => l.priceType === 'starting_at')
  const deposit = cartDeposit(cartItems.map((i) => i.deposit), settings.deposit, subtotalCents, isQuote)
  const pricing: PricingSnapshot = {
    currency: 'usd',
    lines,
    subtotalCents,
    totalCents: subtotalCents,
    isEstimate,
    depositCents: deposit.cents,
    balanceCents: Math.max(0, subtotalCents - deposit.cents),
    durationMin: 0,
    depositRule: deposit.rule,
  }
  const approval = cartItems.some((i) => (i.approvalMode ?? settings.approval) === 'manual')

  return {
    ok: true,
    plan: {
      pricing,
      ...decideCollection({ depositCents: deposit.cents, approval, settings, cardAvailable, afterQuote: isEstimate, choice }),
      lines,
      answers,
      isEstimate,
      leadTimeMin: Math.max(settings.preorderLeadTimeMin, ...cartItems.map((i) => i.leadTimeMin ?? 0)),
      weekdays: commonWeekdays(cartItems.map((i) => i.availableWeekdays)),
      units: lines.reduce((sum, l) => sum + l.quantity, 0),
    },
  }
}

/** The next allowed quantity at or above `wanted` (min, then min + k·increment, capped at max). */
export function snapQuantity(wanted: number, c: { increment: number; min: number; max: number | null }): number {
  if (wanted <= c.min) return c.min
  const steps = Math.ceil((wanted - c.min) / c.increment)
  const q = c.min + steps * c.increment
  if (c.max === null || q <= c.max) return q
  // The largest allowed value not above max
  return c.min + Math.floor((c.max - c.min) / c.increment) * c.increment
}
