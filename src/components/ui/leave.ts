/** The parts of `window` leaveFor uses (a stub in tests) */
export type LeavingWindow = Pick<Window, 'location' | 'addEventListener'>

/**
 * Leaves for a page outside the app (Stripe Checkout, Stripe onboarding). The only way the app
 * navigates away by hand (ESLint enforces it): a page left this way still shows the button that
 * was busy leaving, so when the browser's Back button restores it from the back-forward cache it
 * reloads instead, and every button works again.
 */
export function leaveFor(url: string, win: LeavingWindow = window): void {
  win.addEventListener('pageshow', (event) => {
    if (event.persisted) win.location.reload()
  })
  win.location.assign(url)
}
