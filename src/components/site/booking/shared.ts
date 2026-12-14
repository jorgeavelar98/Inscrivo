/** Days shown at once in the time step */
export const WEEK = 7

/** A local date's parts for a day chip (weekday, day of month, month), independent of the browser's zone. */
export function dayChip(date: string, locale: string): { weekday: string; day: string; month: string } {
  const at = new Date(`${date}T12:00:00Z`)
  const part = (options: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat(locale, { timeZone: 'UTC', ...options }).format(at)
  return { weekday: part({ weekday: 'short' }), day: part({ day: 'numeric' }), month: part({ month: 'short' }) }
}

export const fieldClasses =
  'w-full rounded-xl border border-site-border bg-site-bg px-3.5 py-2.5 text-base text-site-text placeholder:text-site-muted focus:border-brand focus:outline-none focus:ring-2 focus:ring-brand/30'
