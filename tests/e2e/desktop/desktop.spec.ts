import { expect, test } from '@playwright/test'
import { APP, NAILS } from '../helpers'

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
