import { describe, expect, it } from 'vitest'
import { checkoutReturnUrls, manageTokenFromReturnUrl, payCanceledPath } from './links'

const token = 'a'.repeat(40) + '_-9'
const site = (path: string) => `https://nails.example.com${path}`

describe('checkout return links', () => {
  it('sends the customer back to the booking pay page, with the session on success', () => {
    expect(checkoutReturnUrls(site, token)).toEqual({
      successUrl: `https://nails.example.com/booking/${token}/pay?session_id={CHECKOUT_SESSION_ID}`,
      cancelUrl: `https://nails.example.com/booking/${token}/pay?canceled=1`,
    })
  })

  it('reads the token back from a success URL as Stripe returns it', () => {
    expect(manageTokenFromReturnUrl(checkoutReturnUrls(site, token).successUrl)).toBe(token)
    expect(manageTokenFromReturnUrl(`http://test-nails.localhost:3000/booking/${token}/pay?session_id=cs_test_1`)).toBe(token)
  })

  it('refuses anything that is not a pay page with a well-formed token', () => {
    expect(manageTokenFromReturnUrl(null)).toBeNull()
    expect(manageTokenFromReturnUrl('not a url')).toBeNull()
    expect(manageTokenFromReturnUrl(`https://x.com/booking/${token}`)).toBeNull()
    expect(manageTokenFromReturnUrl('https://x.com/booking/short/pay')).toBeNull()
    expect(manageTokenFromReturnUrl(`https://x.com/other/${token}/pay`)).toBeNull()
  })
})

describe('leaving Stripe without paying', () => {
  it('lands on the same page from Stripe\'s back link and from the browser\'s Back button', () => {
    expect(site(payCanceledPath(token))).toBe(checkoutReturnUrls(site, token).cancelUrl)
  })
})
