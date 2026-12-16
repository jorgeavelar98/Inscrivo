import { expect, test } from '@playwright/test'
import { APP, NAILS } from '../helpers'
import { NAILS_SITE, accountCustomer, signInToAccount } from '../account-fixtures'

test('the Website tabs show the live preview beside the editor', async ({ page }) => {
  await page.goto(`${APP}/${NAILS}/website/home`)
  const frame = page.locator('iframe[src="/_preview"]')
  await expect(frame).toBeVisible()
  await expect(page.getByText('The live preview shows on a larger screen')).toBeHidden()
  // Beside the form, not under it
  const box = (await frame.boundingBox())!
  expect(box.x).toBeGreaterThan(page.viewportSize()!.width / 2)
})

test('desktop keeps the sidebar and has no bottom tab bar', async ({ page }) => {
  await page.goto(`${APP}/${NAILS}/bookings`)
  await expect(page.locator('aside').getByRole('link', { name: 'Bookings' })).toBeVisible()
  await expect(page.locator('aside').getByRole('link', { name: 'Settings' })).toBeVisible()
  await expect(page.locator('nav[data-bottom-nav]')).toBeHidden()
})

test('a customer finds their bookings from the header and signs in', async ({ browser }) => {
  // A customer, not the signed-in owner
  const context = await browser.newContext({ storageState: { cookies: [], origins: [] } })
  const page = await context.newPage()
  const { email, upcoming } = await accountCustomer(new Date(Date.UTC(2031, 2, 17, 17)))
  await page.goto(`${NAILS_SITE}/`)
  await page.getByRole('navigation').getByRole('link', { name: 'My bookings' }).click()
  await signInToAccount(page, email)
  await page.locator(`a[href="/account/${upcoming}"]`).click()
  await expect(page.getByRole('link', { name: 'Change time' })).toBeVisible()
  await context.close()
})
