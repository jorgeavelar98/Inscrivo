import { expect, test } from '@playwright/test'
import { adminClient } from '../../db/local'
import { APP, BAKERY, BAKERY_ID, NAILS, expectNoHorizontalScroll, openDialog } from '../helpers'

/**
 * Website → Domains on a phone. Doesn't rename test-nails or add a real domain (no Vercel token
 * locally, and other specs share the business's slug): checks the page itself, the address-check
 * debounce without saving, and that adding a domain fails the way it should with Vercel
 * unconfigured. The slug-change itself and the Vercel-backed actions are covered in
 * tests/db/domains.test.ts against a stubbed Vercel.
 */
test('shows the business’s own address, with no live preview beside it', async ({ page }) => {
  await page.goto(`${APP}/${NAILS}/website/domains`)
  await expect(page.getByText('test-nails.localhost:3000')).toBeVisible()
  await expect(page.getByText('No custom domain yet.')).toBeVisible()
  await expect(page.locator('iframe')).toHaveCount(0)
  await expectNoHorizontalScroll(page)
})

test('checks an address as the owner types it, without saving', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== 'phone-390', 'one dialog instance: one project')
  await page.goto(`${APP}/${NAILS}/website/domains`)
  await page.getByRole('button', { name: 'Change' }).click()
  const dialog = openDialog(page)
  await expect(dialog.getByText('Change your address')).toBeVisible()
  const input = dialog.locator('input[type="text"], input:not([type])').first()

  await input.fill('test-bakery')
  await expect(dialog.getByText('Taken')).toBeVisible()
  await expect(dialog.getByRole('button', { name: 'Save address' })).toBeDisabled()

  await input.fill(`domains-spec-${Date.now()}`)
  await expect(dialog.getByText('Available')).toBeVisible()
  await expect(dialog.getByRole('button', { name: 'Save address' })).toBeEnabled()
  await expectNoHorizontalScroll(page)

  // Closed without saving: test-nails keeps its slug for every other spec
  await dialog.getByRole('button', { name: 'Cancel' }).click()
  await expect(page.getByText('test-nails.localhost:3000')).toBeVisible()
})

test('adding a domain fails cleanly with Vercel unconfigured locally', async ({ page }) => {
  await page.goto(`${APP}/${NAILS}/website/domains`)
  const input = page.getByPlaceholder('yourbusiness.com')
  await input.fill(`domains-spec-add-${Date.now()}.example.com`)
  await page.getByRole('button', { name: 'Add domain' }).click()
  // Refused (domains_unavailable: no Vercel token locally), not added, and the typed value survives
  // so the owner doesn't have to retype it once it is configured
  await expect(page.getByText('No custom domain yet.')).toBeVisible()
  await expect(input).not.toHaveValue('')
})

test.describe('a plan without custom domains or booking', () => {
  // Test Bakery, so test-nails keeps its plan for the specs running beside this one
  test.describe.configure({ mode: 'serial' })
  const admin = adminClient()
  test.beforeAll(async () => {
    await admin.from('businesses').update({ entitlements: { customDomain: false, booking: false } }).eq('id', BAKERY_ID)
  })
  test.afterAll(async () => {
    await admin.from('businesses').update({ entitlements: {} }).eq('id', BAKERY_ID)
  })

  test('still shows the address and its Change button, and says custom domains aren’t on the plan', async ({ page }) => {
    await page.goto(`${APP}/${BAKERY}/website/domains`)
    await expect(page.getByText('test-bakery.localhost:3000')).toBeVisible()
    await expect(page.getByRole('button', { name: 'Change' })).toBeVisible()
    await expect(page.getByText('Custom domains aren’t part of this plan.')).toBeVisible()
    await expect(page.getByPlaceholder('yourbusiness.com')).toHaveCount(0)
    await expectNoHorizontalScroll(page)
  })

  test('Settings opens on Team, and its tabs are the ones its pages allow', async ({ page }) => {
    await page.goto(`${APP}/${BAKERY}/settings`)
    await expect(page).toHaveURL(/\/settings\/team$/)
    const tabs = page.getByRole('navigation', { name: 'Settings' })
    await expect(tabs.getByRole('link', { name: 'Team' })).toBeVisible()
    await expect(tabs.getByRole('link', { name: 'Booking rules' })).toHaveCount(0)
    await expect(tabs.getByRole('link', { name: 'Calendar' })).toHaveCount(0)
    // The page behind the missing tab is refused too, by the same gate
    await page.goto(`${APP}/${BAKERY}/settings/booking`)
    await expect(page.getByRole('heading', { name: 'Page not found' })).toBeVisible()
  })
})
