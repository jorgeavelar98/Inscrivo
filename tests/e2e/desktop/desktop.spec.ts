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

test('Domains has no live preview, even on desktop', async ({ page }) => {
  await page.goto(`${APP}/${NAILS}/website/domains`)
  await expect(page.locator('iframe')).toHaveCount(0)
})

test('the live preview follows the tab on client navigation, not only on a full load', async ({ page }) => {
  const frame = page.locator('iframe[src="/_preview"]')
  const tabs = page.getByRole('navigation', { name: 'Website' })
  // Opened on an editor tab: the preview is there, and goes when Domains is tapped
  await page.goto(`${APP}/${NAILS}/website/home`)
  await expect(frame).toBeVisible()
  await tabs.getByRole('link', { name: 'Domains' }).click()
  await expect(page).toHaveURL(/\/website\/domains/)
  await expect(frame).toHaveCount(0)
  // And the other way round: opened on Domains, the preview appears when an editor tab is tapped
  await page.goto(`${APP}/${NAILS}/website/domains`)
  await expect(frame).toHaveCount(0)
  await tabs.getByRole('link', { name: 'Content' }).click()
  await expect(page).toHaveURL(/\/website\/content/)
  await expect(frame).toBeVisible()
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
