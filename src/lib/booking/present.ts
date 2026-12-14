/**
 * How booking and order amounts read to people (emails, the manage page, the order flow and the
 * dashboard), so every screen words the same case the same way.
 */
import type { Messages } from '@/lib/i18n/messages'
import { fmt } from '@/lib/i18n/locale'
import { formatMoney } from '@/lib/money'

/**
 * A total: "$86", "from $60" (with `from`, for an estimate) or "Price on request" while an
 * estimate has no price yet (an order of quote-priced items is 0 until the business sets it).
 */
export function totalLabel(p: { totalCents: number; isEstimate: boolean }, m: Messages, locale: string, opts: { from?: boolean } = {}): string {
  if (p.isEstimate && p.totalCents === 0) return m.common.priceOnRequest
  return p.isEstimate && opts.from ? fmt(m.common.from, { price: formatMoney(p.totalCents, locale) }) : formatMoney(p.totalCents, locale)
}
