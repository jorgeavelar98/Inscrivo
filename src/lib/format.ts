/**
 * Dates on the operator pages are calendar days for the operators, who work in California.
 * Formatting always uses this zone, never the runtime's own: the server renders in UTC and the
 * browser in local time, so anything else could show a different day before and after hydration.
 */
export const OPERATOR_TIME_ZONE = 'America/Los_Angeles'

/** "Dec 11, '26" in the operators' time zone, or an em dash when there's no date. */
export function formatDate(dateStr: string | null): string {
  if (!dateStr) return '—'
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: OPERATOR_TIME_ZONE,
    month: 'short',
    day: 'numeric',
    year: '2-digit',
  }).formatToParts(new Date(dateStr))
  const part = (type: Intl.DateTimeFormatPartTypes) => parts.find((p) => p.type === type)?.value ?? ''
  return `${part('month')} ${part('day')}, '${part('year')}`
}

/** Today in the operators' time zone as YYYY-MM-DD (the format of date-only columns like leads.next_follow_up). */
export function todayForOperators(): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: OPERATOR_TIME_ZONE,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date())
}

const usd = new Intl.NumberFormat('en-US', {
  style: 'currency',
  currency: 'USD',
  minimumFractionDigits: 0,
  maximumFractionDigits: 0,
})

/** Whole dollars from cents: 9900 → "$99", 118800 → "$1,188"; an em dash when there's no amount. */
export function formatCurrency(cents: number | null): string {
  return cents == null ? '—' : usd.format(cents / 100)
}

/**
 * A link target from a value that may be a bare domain ("example.com", as custom_domain is stored).
 * Without a scheme the browser reads it as a path on the current site, so https:// is added.
 */
export function toExternalUrl(value: string): string {
  return /^[a-z][a-z0-9+.-]*:\/\//i.test(value) ? value : `https://${value}`
}
