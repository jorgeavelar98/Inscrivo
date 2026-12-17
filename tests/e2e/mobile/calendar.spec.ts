import { expect, test } from '@playwright/test'
import { adminClient } from '../../db/local'
import { APP, BAKERY, BAKERY_ID, NAILS, NAILS_ID, expectNoHorizontalScroll, openDialog } from '../helpers'

/**
 * Settings → Calendar on a phone: get the business's feed link, see it work, get a new one (the
 * old one stops), turn it off. Test-nails has one business feed, so this runs in one phone
 * project only (both would race for it); the other checks the page fits.
 */
test('the owner gets a calendar link, renews it and turns it off', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== 'phone-390', 'one business feed: one project')
  const admin = adminClient()
  const startedAt = new Date().toISOString()
  await admin.from('calendar_feeds').update({ revoked_at: startedAt }).eq('business_id', NAILS_ID).is('staff_id', null).is('revoked_at', null)
  try {
    await page.goto(`${APP}/${NAILS}/settings/calendar`)
    const row = page.getByRole('listitem').filter({ hasText: 'All bookings' })
    await expect(row.getByText('Off', { exact: true })).toBeVisible()
    await expectNoHorizontalScroll(page)

    await row.getByRole('button', { name: 'Get link' }).click()
    let dialog = openDialog(page)
    await expect(dialog.getByText('Your calendar link')).toBeVisible()
    const first = (await dialog.getByTestId('feed-url').textContent())!
    expect(first).toMatch(/^http:\/\/app\.localhost:3000\/api\/calendar\/[A-Za-z0-9_-]{43}\.ics$/)
    await expect(dialog.getByRole('link', { name: 'Open in calendar app' })).toHaveAttribute('href', first.replace('http://', 'webcal://'))
    await expectNoHorizontalScroll(page)
    const feed = await page.request.get(first)
    expect(feed.status()).toBe(200)
    expect(feed.headers()['content-type']).toBe('text/calendar; charset=utf-8')
    expect(await feed.text()).toContain('BEGIN:VCALENDAR')
    await dialog.getByRole('button', { name: 'Close' }).first().click()
    await expect(row.getByText('On', { exact: true })).toBeVisible()

    await row.getByRole('button', { name: 'New link' }).click()
    await openDialog(page).getByRole('button', { name: 'New link' }).click()
    dialog = openDialog(page)
    await expect(dialog.getByText('Your calendar link')).toBeVisible()
    const second = (await dialog.getByTestId('feed-url').textContent())!
    expect(second).not.toBe(first)
    expect((await page.request.get(first)).status()).toBe(404)
    expect((await page.request.get(second)).status()).toBe(200)
    await dialog.getByRole('button', { name: 'Close' }).first().click()

    await row.getByRole('button', { name: 'Turn off' }).click()
    await openDialog(page).getByRole('button', { name: 'Turn off' }).click()
    await expect(row.getByText('Off', { exact: true })).toBeVisible()
    expect((await page.request.get(second)).status()).toBe(404)
  } finally {
    await admin.from('calendar_feeds').delete().eq('business_id', NAILS_ID).gte('created_at', startedAt)
  }
})

/**
 * Test Bakery takes preorders only. Its one staff row (the owner, from onboarding) offers no
 * appointments, so its per-staff feed shouldn't appear at all: only "All bookings" does.
 */
test('a preorder-only business offers no per-staff calendar feed', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== 'phone-390', 'one business feed: one project')
  const admin = adminClient()
  const { data: staff, error } = await admin.from('staff').insert({ business_id: BAKERY_ID, name: 'Test Bakery' }).select('id').single()
  if (error) throw error
  try {
    await page.goto(`${APP}/${BAKERY}/settings/calendar`)
    await expect(page.getByRole('listitem').filter({ hasText: 'All bookings' })).toBeVisible()
    await expect(page.getByRole('listitem').filter({ hasText: 'Test Bakery' })).toHaveCount(0)
    await expectNoHorizontalScroll(page)
  } finally {
    await admin.from('staff').delete().eq('id', staff.id)
  }
})
