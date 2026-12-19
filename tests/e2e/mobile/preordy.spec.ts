import { expect, test } from '@playwright/test'
import { expectNoHorizontalScroll } from '../helpers'

/** preordy.com: every path shows that Preordy moved, and an old storefront link goes to the business's site. */
const MARKETING = 'http://localhost:3000'

test('the Preordy page fits a phone and links to the dashboard and the marketing site', async ({ page }) => {
  await page.goto(`${MARKETING}/preordy`)
  await expect(page.getByRole('heading', { level: 1, name: 'Preordy is now Inscrivo' })).toBeVisible()
  await expect(page).toHaveTitle('Preordy is now Inscrivo')
  await expect(page.getByRole('link', { name: 'Go to my dashboard' })).toHaveAttribute('href', 'http://app.localhost:3000/')
  await expect(page.getByRole('link', { name: 'See what Inscrivo does' })).toHaveAttribute('href', 'http://localhost:3000/')
  await expectNoHorizontalScroll(page)
})

test('preordy.com shows the page on any path and sends storefront links to the business', async ({ request }) => {
  for (const path of ['/', '/vendors/dashboard']) {
    const res = await request.get(`${MARKETING}${path}`, { headers: { host: 'preordy.com' }, maxRedirects: 0 })
    expect(res.status()).toBe(200)
    expect(await res.text()).toContain('Preordy is now Inscrivo')
  }
  const storefront = await request.get(`${MARKETING}/b/test-nails`, { headers: { host: 'preordy.com' }, maxRedirects: 0 })
  expect(storefront.status()).toBe(301)
  expect(storefront.headers().location).toBe('http://test-nails.localhost:3000/')
})
