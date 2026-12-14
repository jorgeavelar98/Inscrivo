/**
 * Prices a booking from catalog data and the customer's choices. Pure: the booking page shows the
 * result live and the server recomputes it from the database before insert (never trusting the
 * client's numbers), then freezes it into bookings.pricing_snapshot.
 */
import type { CatalogItem, OptionGroup, PriceType } from '@/lib/catalog/schema'
import type { DepositRule } from './settings'

/** groupId -> chosen option ids */
export type Selections = Record<string, string[]>

export interface LineInput {
  item: Pick<CatalogItem, 'id' | 'name' | 'priceCents' | 'priceType' | 'durationMin' | 'optionGroups' | 'quantityConstraints'>
  selections: Selections
  quantity: number
  /** staff_services overrides for the chosen provider */
  staffOverride?: { priceCents: number | null; durationMin: number | null } | null
}

export interface PricedOption {
  groupId: string
  groupName: string
  optionId: string
  label: string
  priceDeltaCents: number
  durationDeltaMin: number
}

export interface PricedLine {
  itemId: string
  name: string
  quantity: number
  priceType: PriceType
  unitBaseCents: number
  options: PricedOption[]
  unitTotalCents: number
  lineTotalCents: number
  durationMin: number
}

export interface PricingSnapshot {
  currency: 'usd'
  lines: PricedLine[]
  subtotalCents: number
  totalCents: number
  /** The total is a floor ("from") or unknown until the business quotes */
  isEstimate: boolean
  depositCents: number
  balanceCents: number
  /** Appointment length without buffer (sum of lines; one line for appointments) */
  durationMin: number
  /** The deposit rule used, so a later price change recomputes the deposit the same way */
  depositRule?: DepositRule
  /** Set when the business changed the total (a quote or estimate made final) */
  adjustment?: { fromCents: number; toCents: number; note: string | null; at: string }
}

export type SelectionProblem = { groupId: string; code: 'required' | 'too_few' | 'too_many' | 'unknown_option' }

export function validateSelections(groups: OptionGroup[], selections: Selections): SelectionProblem[] {
  const problems: SelectionProblem[] = []
  for (const group of groups) {
    const chosen = selections[group.id] ?? []
    const valid = new Set(group.options.map((o) => o.id))
    if (chosen.some((id) => !valid.has(id))) problems.push({ groupId: group.id, code: 'unknown_option' })
    const min = Math.max(group.minSelect, group.required ? 1 : 0)
    if (chosen.length === 0 && min > 0) problems.push({ groupId: group.id, code: 'required' })
    else if (chosen.length < min) problems.push({ groupId: group.id, code: 'too_few' })
    if (group.maxSelect !== null && chosen.length > group.maxSelect) problems.push({ groupId: group.id, code: 'too_many' })
  }
  return problems
}

export function quantityProblem(
  quantity: number,
  c: { increment: number; min: number; max: number | null },
): 'too_few' | 'too_many' | 'step' | null {
  if (!Number.isInteger(quantity) || quantity < c.min) return 'too_few'
  if (c.max !== null && quantity > c.max) return 'too_many'
  if ((quantity - c.min) % c.increment !== 0) return 'step'
  return null
}

export function priceLine({ item, selections, quantity, staffOverride }: LineInput): PricedLine {
  const options: PricedOption[] = []
  for (const group of item.optionGroups) {
    for (const optionId of selections[group.id] ?? []) {
      const option = group.options.find((o) => o.id === optionId)
      if (!option) continue
      options.push({
        groupId: group.id,
        groupName: group.name,
        optionId,
        label: option.label,
        priceDeltaCents: option.priceDeltaCents,
        durationDeltaMin: option.durationDeltaMin,
      })
    }
  }
  const base =
    item.priceType === 'free' || item.priceType === 'quote' ? 0 : (staffOverride?.priceCents ?? item.priceCents ?? 0)
  const unitTotalCents = Math.max(0, base + options.reduce((sum, o) => sum + o.priceDeltaCents, 0))
  const durationMin = (staffOverride?.durationMin ?? item.durationMin ?? 0) + options.reduce((sum, o) => sum + o.durationDeltaMin, 0)
  return {
    itemId: item.id,
    name: item.name,
    quantity,
    priceType: item.priceType,
    unitBaseCents: base,
    options,
    unitTotalCents,
    lineTotalCents: unitTotalCents * quantity,
    durationMin,
  }
}

export function depositFor(rule: DepositRule, totalCents: number, isQuote: boolean): number {
  switch (rule.type) {
    case 'none':
      return 0
    case 'fixed':
      return isQuote ? Math.round(rule.value) : Math.min(Math.round(rule.value), totalCents)
    case 'percent':
      return isQuote ? 0 : Math.round((totalCents * Math.min(100, rule.value)) / 100)
    case 'full':
      return isQuote ? 0 : totalCents
  }
}

export function priceBooking(lines: LineInput[], depositRule: DepositRule): PricingSnapshot {
  const priced = lines.map(priceLine)
  const subtotalCents = priced.reduce((sum, l) => sum + l.lineTotalCents, 0)
  const isQuote = priced.some((l) => l.priceType === 'quote')
  const isEstimate = isQuote || priced.some((l) => l.priceType === 'starting_at')
  const depositCents = depositFor(depositRule, subtotalCents, isQuote)
  return {
    currency: 'usd',
    lines: priced,
    subtotalCents,
    totalCents: subtotalCents,
    isEstimate,
    depositCents,
    balanceCents: Math.max(0, subtotalCents - depositCents),
    durationMin: priced.reduce((sum, l) => sum + l.durationMin, 0),
  }
}
