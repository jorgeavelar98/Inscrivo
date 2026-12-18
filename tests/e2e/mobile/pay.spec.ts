import { expect, test } from '@playwright/test'
import type { Json } from '@/lib/db/types'
import { generateToken, hashToken } from '@/lib/tokens'
import { adminClient } from '../../db/local'
import { E2E_EMAIL_PREFIX, NAILS_ID, expectNoHorizontalScroll } from '../helpers'
import { signInToAccount } from '../account-fixtures'

/**
 * The pay page on a phone, for a booking held for its card deposit when the business can't take
 * card money (the seeded test-nails has no Stripe account locally, the same branch a locked
 * business or a plan without deposits takes): it says why, offers no payment, and still lets the
 * customer give the time back at once. Teardown removes the fixture customer and its booking.
 */
const NAILS_SITE = 'http://test-nails.localhost:3000'
const admin = adminClient()

async function heldBooking(project: string, day = 0): Promise<{ id: string; path: string; manage: string; email: string; reference: string }> {
  const { data: staff } = await admin.from('staff').select('id').eq('business_id', NAILS_ID).order('sort').limit(1).single()
  const { data: customer, error: customerError } = await admin
    .from('customers')
    .insert({ business_id: NAILS_ID, name: 'E2E Pay Customer', email: `${E2E_EMAIL_PREFIX}pay.${Math.random().toString(36).slice(2, 10)}@example.com`, locale: 'en' })
    .select('id, email')
    .single()
  if (customerError) throw customerError
  // A day in 2031 per phone project, so the two phones never hold each other's time
  const base = (project.includes('360') ? Date.UTC(2031, 2, 3, 17) : Date.UTC(2031, 2, 10, 17)) + day * 86_400_000
  for (let i = 0; i < 24; i++) {
    const start = new Date(base + i * 15 * 60_000)
    const token = generateToken()
    const reference = `E2E${Math.random().toString(36).slice(2, 7).toUpperCase()}`
    const { data, error } = await admin.rpc('create_booking', {
      p: {
        business_id: NAILS_ID, reference, type: 'appointment', status: 'awaiting_payment',
        customer_id: customer.id, staff_id: staff!.id, starts_at: start.toISOString(), ends_at: new Date(start.getTime() + 15 * 60_000).toISOString(),
        local_date: start.toISOString().slice(0, 10), buffer_after_min: 0, hold_expires_at: new Date(Date.now() + 30 * 60_000).toISOString(),
        payment_snapshot: { method: 'card', depositCents: 2000, depositStatus: 'awaiting', paidCents: 0, statusAfterPayment: 'confirmed' },
        manage_token_hash: hashToken(token), audit: [],
      } as unknown as Json,
    })
    if (!error) return { id: data as string, path: `/booking/${token}/pay`, manage: `/booking/${token}`, email: customer.email!, reference }
    if (!error.message.includes('SLOT_TAKEN')) throw new Error(`create_booking: ${error.message}`)
  }
  throw new Error('no free time')
}

test('a held booking the business can’t take card money for says why, offers no payment, and can be let go', async ({ page }, testInfo) => {
  const { id, path } = await heldBooking(testInfo.project.name)
  await page.goto(`${NAILS_SITE}${path}`)
  await expect(page.getByRole('heading', { name: 'Your time is held' })).toBeVisible()
  await expect(page.getByRole('alert').filter({ hasText: "Card payments aren't available right now. Please try again later." })).toBeVisible()
  await expect(page.getByRole('button', { name: /^Pay / })).toHaveCount(0)
  await expectNoHorizontalScroll(page)
  if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/pay-refused-${testInfo.project.name}.png`, fullPage: true })

  await page.getByRole('button', { name: 'Cancel and let the time go' }).click()
  await page.getByRole('button', { name: 'Cancel and let the time go' }).click()
  await expect(page.getByRole('heading', { name: 'Time released' })).toBeVisible()
  await expect.poll(async () => (await admin.from('bookings').select('status').eq('id', id).single()).data?.status).toBe('canceled')
  await expectNoHorizontalScroll(page)
})

// The review's finding: the manage page and /account linked to the pay page only while a card could
// be paid, so a held booking the business can't take card money for had nothing to tap (payStep)
test('a held booking the business can’t take card money for leads to its options from the manage page and /account', async ({ page }, testInfo) => {
  const { manage, email, reference } = await heldBooking(testInfo.project.name, 1)
  await page.goto(`${NAILS_SITE}${manage}`)
  await page.getByRole('link', { name: 'Waiting for payment · see options', exact: true }).click()
  await expect(page.getByRole('heading', { name: 'Your time is held' })).toBeVisible()
  await expect(page.getByRole('button', { name: 'Cancel and let the time go' })).toBeVisible()

  await signInToAccount(page, email)
  const entry = page.locator(`a[href="/account/${reference}"]`)
  await expect(entry).toContainText('Waiting for payment · see options')
  await expectNoHorizontalScroll(page)
  await entry.click()
  await expect(page).toHaveURL(`${NAILS_SITE}/account/${reference}`)
  await page.getByRole('link', { name: 'Waiting for payment · see options', exact: true }).click()
  await expect(page.getByRole('heading', { name: 'Your time is held' })).toBeVisible()
  await expect(page.getByRole('button', { name: 'Cancel and let the time go' })).toBeVisible()
  await expectNoHorizontalScroll(page)
})
