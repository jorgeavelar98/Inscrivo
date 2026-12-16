import { expect, test } from '@playwright/test'
import { NAILS_SITE, accountCustomer, signInToAccount } from '../account-fixtures'
import { expectNoHorizontalScroll } from '../helpers'

/**
 * A customer's /account on a phone: found from the menu, signed in with the emailed code, their
 * bookings listed, one canceled from its own page, its calendar file, and signing out.
 */
test('signs in, lists, cancels from a booking, and signs out', async ({ page }, info) => {
  const start = info.project.name.includes('360') ? Date.UTC(2031, 2, 3, 17) : Date.UTC(2031, 2, 10, 17)
  const { email, upcoming, past } = await accountCustomer(new Date(start))

  await page.goto(`${NAILS_SITE}/`)
  await page.getByRole('button', { name: 'Menu' }).click()
  await page.getByRole('link', { name: 'My bookings' }).click()
  await expect(page.getByRole('heading', { name: 'My bookings' })).toBeVisible()
  await expectNoHorizontalScroll(page)

  await signInToAccount(page, email)
  const upcomingList = page.locator('section').filter({ has: page.getByRole('heading', { name: 'Upcoming' }) })
  const pastList = page.locator('section').filter({ has: page.getByRole('heading', { name: 'Past' }) })
  await expect(upcomingList.locator(`a[href="/account/${upcoming}"]`)).toBeVisible()
  await expect(pastList.locator(`a[href="/account/${past}"]`)).toContainText('Completed')
  await expectNoHorizontalScroll(page)

  await upcomingList.locator(`a[href="/account/${upcoming}"]`).click()
  await expect(page.getByText(upcoming)).toBeVisible()
  // Its calendar file, for the signed-in customer only
  const ics = await page.request.get(`${NAILS_SITE}/account/${upcoming}/calendar`)
  expect(ics.headers()['content-type']).toContain('text/calendar')
  expect(await ics.text()).toContain('E2E Manicure')

  await page.getByRole('button', { name: 'Cancel booking' }).click()
  await page.getByRole('button', { name: 'Cancel booking' }).click()
  await expect(page.getByRole('status').filter({ hasText: 'Your booking is canceled.' })).toBeVisible()
  await expectNoHorizontalScroll(page)

  await page.getByRole('link', { name: /All your bookings/ }).click()
  await expect(pastList.locator(`a[href="/account/${upcoming}"]`)).toContainText('Canceled')
  await page.getByRole('button', { name: 'Sign out' }).click()
  await expect(page.locator('#book-destination')).toBeVisible()
  // Signed out, a booking's page goes back to sign in, and its file is gone
  await page.goto(`${NAILS_SITE}/account/${upcoming}`)
  await expect(page).toHaveURL(`${NAILS_SITE}/account`)
  expect((await page.request.get(`${NAILS_SITE}/account/${upcoming}/calendar`)).status()).toBe(404)
})
