import { expect, test, type Page } from '@playwright/test'
import { APP, BAKERY, NAILS, dialogHistoryGone, openDialog } from '../helpers'

/**
 * The dashboard's bottom tab bar on phones. (The Next.js dev tools button sits over the Overview
 * tab in development, so these tests don't tap Overview.)
 */
const bar = (page: Page) => page.locator('nav[data-bottom-nav]')
const tabNames = (page: Page) => bar(page).locator('li').evaluateAll((lis) => lis.map((li) => (li.textContent ?? '').replace(/\d+/g, '').trim()))

test('an appointment business gets Overview, Bookings, Services and Website as tabs', async ({ page }) => {
  await page.goto(`${APP}/${NAILS}`)
  expect(await tabNames(page)).toEqual(['Overview', 'Bookings', 'Services', 'Website', 'More'])
})

test('a food business gets Overview, Orders (with its pending count), Menu and Website', async ({ page }) => {
  await page.goto(`${APP}/${BAKERY}`)
  expect(await tabNames(page)).toEqual(['Overview', 'Orders', 'Menu', 'Website', 'More'])
  // The setup project adds a pending order, so the badge is there
  await expect(bar(page).getByRole('link', { name: /Orders/ }).getByLabel(/waiting for your answer/)).toBeVisible()
})

test('the bar stays at the bottom of the screen and nothing hides behind it', async ({ page }) => {
  await page.goto(`${APP}/${NAILS}/settings/booking`)
  const viewport = page.viewportSize()!
  await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight))
  const box = (await bar(page).boundingBox())!
  expect(Math.round(box.y + box.height)).toBe(viewport.height)
  // The end of the page scrolls clear of the bar
  const lastField = page.locator('main form input').last()
  const field = (await lastField.boundingBox())!
  expect(field.y + field.height).toBeLessThanOrEqual(box.y)
})

test('a tab opens its section and shows as current', async ({ page }) => {
  await page.goto(`${APP}/${NAILS}`)
  await bar(page).getByRole('link', { name: 'Bookings' }).tap()
  await expect(page).toHaveURL(new RegExp(`/${NAILS}/bookings`))
  await expect(bar(page).getByRole('link', { name: 'Bookings' })).toHaveAttribute('aria-current', 'page')
  await bar(page).getByRole('link', { name: 'Website' }).tap()
  await expect(page).toHaveURL(new RegExp(`/${NAILS}/website`))
  await expect(bar(page).getByRole('link', { name: 'Website' })).toHaveAttribute('aria-current', 'page')
})

test('More lists the other sections, the site, language and sign out, and opens a section', async ({ page }) => {
  await page.goto(`${APP}/${NAILS}/bookings`)
  await bar(page).getByRole('button', { name: /More/ }).tap()
  const sheet = openDialog(page)
  for (const name of ['Staff', 'Hours', 'Settings']) await expect(sheet.getByRole('link', { name })).toBeVisible()
  await expect(sheet.getByRole('link', { name: 'View your site' })).toBeVisible()
  await expect(sheet.getByRole('group', { name: 'Language' })).toBeVisible()
  await expect(sheet.getByRole('button', { name: 'Sign out' })).toBeVisible()

  await sheet.getByRole('link', { name: 'Hours' }).tap()
  await expect(page).toHaveURL(new RegExp(`/${NAILS}/hours`))
  await expect(openDialog(page)).toHaveCount(0)
  // Back returns to where More was opened, in one step
  await page.goBack()
  await expect(page).toHaveURL(new RegExp(`/${NAILS}/bookings`))
})

test('Back closes the More sheet', async ({ page }) => {
  await page.goto(`${APP}/${NAILS}/bookings`)
  await bar(page).getByRole('button', { name: /More/ }).tap()
  await expect(openDialog(page)).toBeVisible()
  await page.goBack()
  await expect(openDialog(page)).toHaveCount(0)
  await expect(page).toHaveURL(new RegExp(`/${NAILS}/bookings`))
})

test('tapping the current page in More just closes the sheet', async ({ page }) => {
  await page.goto(`${APP}/${NAILS}/hours`)
  await bar(page).getByRole('button', { name: /More/ }).tap()
  await openDialog(page).getByRole('link', { name: 'Hours' }).tap()
  await expect(openDialog(page)).toHaveCount(0)
  await dialogHistoryGone(page)
  await expect(page).toHaveURL(new RegExp(`/${NAILS}/hours`))
})

test('the Save bar sits above the tab bar', async ({ page }) => {
  await page.goto(`${APP}/${NAILS}/settings/booking`)
  // Typed, not saved: a change shows Discard and Save
  await page.locator('li[aria-label] input').first().fill('Cancellations (edited)')
  await page.locator('li[aria-label] input').first().blur()
  const save = page.getByRole('button', { name: 'Save', exact: true })
  await expect(save).toBeEnabled()
  const saveBox = (await save.boundingBox())!
  const barBox = (await bar(page).boundingBox())!
  expect(saveBox.y + saveBox.height).toBeLessThanOrEqual(barBox.y)
})

test('the tab bar gets out of the way of the keyboard while typing', async ({ page }) => {
  await page.goto(`${APP}/${NAILS}/settings/booking`)
  await expect(bar(page)).toBeVisible()
  await page.locator('main input[type=email]').focus()
  await expect(bar(page)).toBeHidden()
  await page.locator('main input[type=email]').blur()
  await expect(bar(page)).toBeVisible()
})

test('closing the More sheet after a refresh inside it leaves no extra history entry', async ({ page }) => {
  await page.goto(`${APP}/${NAILS}/bookings`)
  await bar(page).getByRole('button', { name: /More/ }).tap()
  const sheet = openDialog(page)
  // Switching the language refreshes the page's server data. Next.js then replaces the history
  // state, dropping the dialog's mark: wait for that, so the refresh has landed before closing
  await sheet.getByRole('button', { name: 'es', exact: true }).tap()
  await dialogHistoryGone(page)
  // The sheet steps back off its history entry once closed
  const steppedBack = page.evaluate(() => new Promise<void>((resolve) => window.addEventListener('popstate', () => resolve(), { once: true })))
  await sheet.getByRole('button', { name: 'Cerrar', exact: true }).tap()
  await expect(openDialog(page)).toHaveCount(0)
  await steppedBack
  await page.goBack()
  await expect(page).not.toHaveURL(new RegExp(`/${NAILS}/bookings`))
})
