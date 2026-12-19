/**
 * The fixed plans' prices as the marketing site shows them: pure and client-safe. They come from
 * Stripe (src/lib/billing/catalog.ts); null when they couldn't be read, and then every price on the
 * page says to ask instead, so the site never shows an amount that isn't what Stripe charges.
 */
import { formatMoney } from '@/lib/money'
import { FIXED_PLANS, type FixedPlan } from './plans'

export interface PlanPrice {
  monthlyCents: number
  /** null: the plan has no setup fee */
  setupCents: number | null
}
export type PublicPrices = Record<FixedPlan, PlanPrice>

/** What one plan card shows: formatted amounts, or null to show "ask us" */
export function planPriceText(prices: PublicPrices | null, plan: FixedPlan, locale: string): { monthly: string; setup: string | null } | null {
  const price = prices?.[plan]
  if (!price) return null
  return { monthly: formatMoney(price.monthlyCents, locale), setup: price.setupCents === null ? null : formatMoney(price.setupCents, locale) }
}

/**
 * Fills an answer that names prices ({basicSetup}, {basicMonthly}, …). Without prices, or when a
 * plan it names has no setup fee to quote, it gives the answer that names none.
 */
export function answerWithPrices(item: { answer: string; answerWithoutPrices?: string }, prices: PublicPrices | null, locale: string): string {
  if (!item.answerWithoutPrices) return item.answer
  const vars: Record<string, string> = {}
  for (const plan of FIXED_PLANS) {
    const text = planPriceText(prices, plan, locale)
    if (!text) return item.answerWithoutPrices
    vars[`${plan}Monthly`] = text.monthly
    if (text.setup) vars[`${plan}Setup`] = text.setup
  }
  const filled = item.answer.replace(/\{(\w+)\}/g, (match, key: string) => vars[key] ?? match)
  return /\{\w+\}/.test(filled) ? item.answerWithoutPrices : filled
}
