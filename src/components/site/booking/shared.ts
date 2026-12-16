import type { DepositCollection } from '@/lib/booking/plan'
import { payCanceledPath } from '@/lib/payments/links'
import { leaveFor, type LeavingWindow } from '@/components/ui/leave'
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

/**
 * How the page shows the deposit being paid, sent with the booking or order: the server books it
 * only that way, and answers `payment_changed` when that changed (refuseChangedCollection).
 */
export function shownCollection(plan: { deposit: { collection: DepositCollection } } | null): DepositCollection {
  return plan?.deposit.collection ?? 'none'
}

/** The parts of `window` goToCheckout uses (a stub in tests) */
type CheckoutWindow = LeavingWindow & Pick<Window, 'history'>

/**
 * Sends the customer to Stripe Checkout for a booking or order: from the booking and order flows
 * and from the pay page alike. The page's history entry becomes the booking's pay page first, so
 * the browser's Back button lands where Stripe's own back link does (payCanceledPath): what is
 * owed, with Pay (and Let go for a hold). leaveFor reloads a page restored from the back-forward
 * cache, so it never shows a button still busy from before.
 */
export function goToCheckout(checkoutUrl: string, manageToken: string, win: CheckoutWindow = window): void {
  win.history.replaceState(null, '', payCanceledPath(manageToken))
  leaveFor(checkoutUrl, win)
}
