import { expect, test } from '@playwright/test'
import { APP, BAKERY, NAILS, expectNoHorizontalScroll } from '../helpers'

/** No dashboard page may scroll sideways on a phone. */
const pages = [
  `${NAILS}`,
  `${NAILS}/bookings`,
  `${NAILS}/catalog`,
  `${NAILS}/staff`,
  `${NAILS}/hours`,
  `${NAILS}/website`,
  `${NAILS}/website/home`,
  `${NAILS}/website/content`,
  `${NAILS}/website/about`,
  `${NAILS}/website/domains`,
  `${NAILS}/settings/booking`,
  `${NAILS}/settings/team`,
  `${NAILS}/settings/calendar`,
  `${BAKERY}`,
  `${BAKERY}/orders`,
  `${BAKERY}/orders?tab=prep`,
  `${BAKERY}/catalog`,
  `${BAKERY}/pickup`,
  `${BAKERY}/hours`,
  `${BAKERY}/settings/booking`,
]

for (const path of pages) {
  test(`/${path} fits the screen`, async ({ page }) => {
    await page.goto(`${APP}/${path}`)
    await expect(page.locator('main')).toBeVisible()
    await expectNoHorizontalScroll(page)
  })
}

test('a long policy title stays inside the Booking rules form', async ({ page }) => {
  await page.goto(`${APP}/${NAILS}/settings/booking`)
  const policy = page.locator('li[aria-label]').first()
  // Typed, not saved
  await policy.getByRole('textbox').first().fill('Cancellations, late arrivals, no-shows and everything in between')
  await expectNoHorizontalScroll(page)
  const box = (await policy.boundingBox())!
  expect(box.x + box.width).toBeLessThanOrEqual(page.viewportSize()!.width)
})
