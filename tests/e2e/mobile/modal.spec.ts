import { expect, test, type Page } from '@playwright/test'
import type { Json } from '@/lib/db/types'
import { adminClient } from '../../db/local'
import { APP, BAKERY, BOOKING_CUSTOMER, E2E_EMAIL_PREFIX, NAILS, NAILS_ID, ORDER_CUSTOMER, dialogHistoryGone, openDialog } from '../helpers'

/**
 * The order and booking details are long dialogs that fill a phone screen. Every way out must work
 * without a keyboard, and none of them may be the "Cancel order" button.
 */
const details = [
  { name: 'order', url: `${APP}/${BAKERY}/orders?tab=list&filter=pending`, customer: ORDER_CUSTOMER },
  { name: 'booking', url: `${APP}/${NAILS}/bookings?filter=pending`, customer: BOOKING_CUSTOMER },
]

async function openDetail(page: Page, customer: string) {
  await page.getByRole('button', { name: new RegExp(customer) }).first().tap()
  await expect(openDialog(page)).toBeVisible()
}

for (const d of details) {
  test.describe(`${d.name} detail`, () => {
    test.beforeEach(async ({ page }) => {
      await page.goto(d.url)
      await openDetail(page, d.customer)
    })

    test('the close button stays visible while the details scroll, and closes them', async ({ page }) => {
      const dialog = openDialog(page)
      const close = dialog.getByRole('button', { name: 'Close' })
      await expect(close).toBeInViewport()
      // Scroll the body to its end: the header (and its X) must not scroll with it
      await dialog.locator('.overflow-y-auto').evaluate((el) => el.scrollTo(0, el.scrollHeight))
      await expect(close).toBeInViewport()
      await close.tap()
      await expect(openDialog(page)).toHaveCount(0)
      await expect(page).toHaveURL(d.url)
    })

    test('Escape closes them', async ({ page }) => {
      await page.keyboard.press('Escape')
      await expect(openDialog(page)).toHaveCount(0)
    })

    test('a tap on the backdrop closes them', async ({ page }) => {
      const box = (await openDialog(page).boundingBox())!
      const viewport = page.viewportSize()!
      await page.touchscreen.tap(viewport.width / 2, Math.min(viewport.height - 2, box.y + box.height + 6))
      await expect(openDialog(page)).toHaveCount(0)
    })

    test('Back closes them and stays on the page', async ({ page }) => {
      await page.goBack()
      await expect(openDialog(page)).toHaveCount(0)
      await expect(page).toHaveURL(d.url)
      // The list still works afterwards, and closing with the X leaves no extra history entry:
      // the next Back leaves the page as it would have without the dialog
      await openDetail(page, d.customer)
      await openDialog(page).getByRole('button', { name: 'Close' }).tap()
      await expect(openDialog(page)).toHaveCount(0)
      await expect(page).toHaveURL(d.url)
      await dialogHistoryGone(page)
      await page.goBack()
      await expect(page).not.toHaveURL(d.url)
    })
  })
}

test('the price dialog over an order: Back returns to the order, then closes it', async ({ page }) => {
  const url = `${APP}/${BAKERY}/orders?tab=list&filter=pending`
  await page.goto(url)
  await openDetail(page, ORDER_CUSTOMER)
  await openDialog(page).getByRole('button', { name: /set price|confirm with price|change price/i }).tap()
  await expect(openDialog(page).getByRole('heading')).not.toHaveText(ORDER_CUSTOMER)
  await page.goBack()
  await expect(openDialog(page).getByRole('heading', { name: ORDER_CUSTOMER })).toBeVisible()
  await page.goBack()
  await expect(openDialog(page)).toHaveCount(0)
  await expect(page).toHaveURL(url)
})

test('an action that closes the booking refreshes the list and leaves history clean', async ({ page }, testInfo) => {
  // Its own booking (one hour per project, so parallel runs don't overlap); teardown removes it
  const admin = adminClient()
  const name = `E2E Decline ${testInfo.project.name}`
  const { data: customer, error } = await admin
    .from('customers')
    .insert({ business_id: NAILS_ID, name, email: `${E2E_EMAIL_PREFIX}decline.${testInfo.project.name}@example.com` })
    .select('id')
    .single()
  if (error) throw error
  const { data: staff } = await admin.from('staff').select('id').eq('business_id', NAILS_ID).order('sort').limit(1).single()
  const hour = testInfo.project.name.endsWith('390') ? 21 : 19
  const booked = await admin.rpc('create_booking', {
    p: {
      business_id: NAILS_ID, reference: `E2ED${hour}`, type: 'appointment', status: 'pending', customer_id: customer.id, staff_id: staff!.id,
      starts_at: `2030-01-08T${hour}:00:00.000Z`, ends_at: `2030-01-08T${hour}:30:00.000Z`, local_date: '2030-01-08', buffer_after_min: 0, audit: [],
    } as unknown as Json,
  })
  if (booked.error) throw new Error(booked.error.message)

  const url = `${APP}/${NAILS}/bookings?filter=pending`
  await page.goto(url)
  await openDetail(page, name)
  await openDialog(page).getByRole('button', { name: 'Decline' }).tap()
  await expect(openDialog(page)).toHaveCount(0)
  await expect(page).toHaveURL(url)
  await expect(page.getByRole('button', { name: new RegExp(name) })).toHaveCount(0)
  await dialogHistoryGone(page)
  await page.goBack()
  await expect(page).not.toHaveURL(url)
})
