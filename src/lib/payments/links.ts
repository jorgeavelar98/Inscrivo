/**
 * Where Stripe Checkout sends the customer back: the booking's own pay page on the business's
 * site (/booking/<token>/pay). The manage token is in the URL Stripe holds, just as in the
 * customer's emails; the pay page and the webhook read it back to reach the booking.
 */

const TOKEN = /^[A-Za-z0-9_-]{43}$/

/** Stripe fills this in with the session's id on the success URL */
export const SESSION_ID_PLACEHOLDER = '{CHECKOUT_SESSION_ID}'

export function payPath(token: string): string {
  return `/booking/${token}/pay`
}

/**
 * Where a customer who leaves Stripe without paying lands: the pay page, saying the time is still
 * held. Stripe's own back link (cancel_url) and the browser's Back button (goToCheckout) both go here.
 */
export function payCanceledPath(token: string): string {
  return `${payPath(token)}?canceled=1`
}

/** success_url and cancel_url for a booking's Checkout session; `site` turns a path into a URL. */
export function checkoutReturnUrls(site: (path: string) => string, token: string): { successUrl: string; cancelUrl: string } {
  return {
    successUrl: site(`${payPath(token)}?session_id=${SESSION_ID_PLACEHOLDER}`),
    cancelUrl: site(payCanceledPath(token)),
  }
}

/** The manage token in a session's success URL, or null for anything else. */
export function manageTokenFromReturnUrl(url: string | null | undefined): string | null {
  if (!url) return null
  let path: string
  try {
    path = new URL(url).pathname
  } catch {
    return null
  }
  const match = path.match(/^\/booking\/([^/]+)\/pay\/?$/)
  return match && TOKEN.test(match[1]) ? match[1] : null
}
