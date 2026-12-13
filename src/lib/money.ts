/** Money is always integer cents in code and the database; format only for display. */
export function formatMoney(cents: number, locale = 'en', currency = 'USD'): string {
  return new Intl.NumberFormat(locale === 'es' ? 'es-US' : 'en-US', {
    style: 'currency',
    currency,
    minimumFractionDigits: cents % 100 === 0 ? 0 : 2,
  }).format(cents / 100)
}

/**
 * "12.5" or "12,50" -> 1250; "1,500" or "1,500.00" -> 150000. A comma followed by exactly three
 * digits groups thousands; otherwise a lone comma is the decimal point. Returns null when the text
 * isn't a price.
 */
export function parseMoneyInput(text: string): number | null {
  let cleaned = text.replace(/[$\s]/g, '')
  if (/^\d{1,3}(,\d{3})+(\.\d{0,2})?$/.test(cleaned)) cleaned = cleaned.replace(/,/g, '')
  else cleaned = cleaned.replace(',', '.')
  if (!/^\d+(\.\d{0,2})?$/.test(cleaned)) return null
  return Math.round(parseFloat(cleaned) * 100)
}

export function centsToInput(cents: number | null): string {
  if (cents === null) return ''
  return (cents / 100).toFixed(cents % 100 === 0 ? 0 : 2)
}
