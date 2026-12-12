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
