import { expect, test } from '@playwright/test'
import type { Json } from '@/lib/db/types'
import { generateToken, hashToken } from '@/lib/tokens'
import { adminClient } from '../../db/local'
import { BAKERY_ID, E2E_EMAIL_PREFIX, NAILS_ID, expectNoHorizontalScroll } from '../helpers'

/**
 * A customer's own booking page on a phone (the manage link, no sign-in): cancel inside the
 * window, withdraw a request, a cancel blocked after the window, an order (cancel only), and
 * moving an appointment to another time.
 * Each test makes its own booking; teardown removes them with their fixture customer.
 */
const NAILS_SITE = 'http://test-nails.localhost:3000'
const BAKERY_SITE = 'http://test-bakery.localhost:3000'
const admin = adminClient()

async function customer(businessId: string) {
  const { data, error } = await admin
    .from('customers')
    .insert({ business_id: businessId, name: 'E2E Manage Customer', email: `${E2E_EMAIL_PREFIX}manage.${Math.random().toString(36).slice(2, 10)}@example.com` })
    .select('id')
    .single()
  if (error) throw error
  return data.id
}

/** Books and returns the booking's own page (its manage link) */
async function book(p: Record<string, unknown>): Promise<{ id: string; path: string }> {
  const token = generateToken()
  const { data, error } = await admin.rpc('create_booking', {
    p: { reference: `E2E${Math.random().toString(36).slice(2, 7).toUpperCase()}`, audit: [], manage_token_hash: hashToken(token), ...p } as unknown as Json,
  })
  if (error) throw new Error(`create_booking: ${error.message}`)
  return { id: data as string, path: `/booking/${token}` }
}

async function appointment(startsAt: Date, status: 'confirmed' | 'pending') {
  const { data: staff } = await admin.from('staff').select('id').eq('business_id', NAILS_ID).order('sort').limit(1).single()
  const customerId = await customer(NAILS_ID)
  // A time nobody else has: the next free quarter hour from startsAt
  for (let i = 0; i < 24; i++) {
    const start = new Date(startsAt.getTime() + i * 15 * 60_000)
    try {
      return await book({
        business_id: NAILS_ID, type: 'appointment', status, customer_id: customerId, staff_id: staff!.id,
        starts_at: start.toISOString(), ends_at: new Date(start.getTime() + 15 * 60_000).toISOString(),
        local_date: start.toISOString().slice(0, 10), buffer_after_min: 0,
      })
    } catch (error) {
      if (!String(error).includes('SLOT_TAKEN')) throw error
    }
  }
  throw new Error('no free time')
}

/** A day in 2031 per phone project, so the two phones never book each other's time */
function day(project: string, offset = 0) {
  const base = project.includes('360') ? Date.UTC(2031, 1, 3, 17) : Date.UTC(2031, 1, 10, 17)
  return new Date(base + offset * 86_400_000)
}

async function statusOf(id: string) {
  const { data } = await admin.from('bookings').select('status').eq('id', id).single()
  return data?.status
}

test('cancels a confirmed booking inside the window, after a confirm step', async ({ page }, info) => {
  const booking = await appointment(day(info.project.name), 'confirmed')
  await page.goto(`${NAILS_SITE}${booking.path}`)
  await page.getByRole('button', { name: 'Cancel booking' }).click()
  await expect(page.getByText('Cancel this booking?')).toBeVisible()
  await expectNoHorizontalScroll(page)
  // Keep it: nothing changes
  await page.getByRole('button', { name: 'Keep it' }).click()
  await expect(page.getByText('Cancel this booking?')).toBeHidden()
  expect(await statusOf(booking.id)).toBe('confirmed')

  await page.getByRole('button', { name: 'Cancel booking' }).click()
  await page.getByRole('button', { name: 'Cancel booking' }).click()
  await expect(page.getByRole('status').filter({ hasText: 'Your booking is canceled.' })).toBeVisible()
  await expect(page.getByText('Canceled', { exact: true })).toBeVisible()
  await expect(page.getByRole('button', { name: 'Cancel booking' })).toHaveCount(0)
  await expectNoHorizontalScroll(page)
  expect(await statusOf(booking.id)).toBe('canceled')
})

test('withdraws a request the business hasn’t answered', async ({ page }, info) => {
  const booking = await appointment(day(info.project.name, 1), 'pending')
  await page.goto(`${NAILS_SITE}${booking.path}`)
  await page.getByRole('button', { name: 'Withdraw request' }).click()
  await expect(page.getByText('Withdraw this request?')).toBeVisible()
  await page.getByRole('button', { name: 'Withdraw request' }).click()
  await expect(page.getByRole('status').filter({ hasText: 'Your request is withdrawn.' })).toBeVisible()
  expect(await statusOf(booking.id)).toBe('canceled')
})

test('sends the customer to the business after the window, with a way to call', async ({ page }) => {
  // Within the next day: the default rules block cancels within 24 hours
  const soon = new Date(Math.ceil((Date.now() + 3 * 3_600_000) / 900_000) * 900_000)
  const booking = await appointment(soon, 'confirmed')
  await page.goto(`${NAILS_SITE}${booking.path}`)
  await expect(page.getByText(/Online changes close 24 hours before/)).toBeVisible()
  await expect(page.getByRole('link', { name: /^Call / })).toHaveAttribute('href', /^tel:/)
  await expect(page.getByRole('button', { name: 'Cancel booking' })).toHaveCount(0)
  await expectNoHorizontalScroll(page)
})

test('cancels a pickup order, which can’t be moved', async ({ page }, info) => {
  const { data: window, error } = await admin.from('pickup_windows').select('id').eq('business_id', BAKERY_ID).eq('weekday', 3).eq('start_time', '10:00:00').single()
  if (error) throw error
  // A Wednesday in 2031, per phone project (10:00–12:00 PST)
  const date = info.project.name.includes('360') ? '2031-02-05' : '2031-02-12'
  const order = await book({
    business_id: BAKERY_ID, type: 'preorder', status: 'confirmed', customer_id: await customer(BAKERY_ID), pickup_window_id: window.id,
    starts_at: `${date}T18:00:00.000Z`, ends_at: `${date}T20:00:00.000Z`, local_date: date, quantity: 1,
    items_snapshot: [{ itemId: null, name: 'Cupcakes', quantity: 1, options: [], notes: null }],
  })
  await page.goto(`${BAKERY_SITE}${order.path}`)
  await expect(page.getByRole('link', { name: 'Change time' })).toHaveCount(0)
  await page.getByRole('button', { name: 'Cancel order' }).click()
  await page.getByRole('button', { name: 'Cancel order' }).click()
  await expect(page.getByRole('status').filter({ hasText: 'Your order is canceled.' })).toBeVisible()
  expect(await statusOf(order.id)).toBe('canceled')
})

test('moves an appointment to another open time', async ({ page }, info) => {
  const booking = await appointment(day(info.project.name, 2), 'confirmed')
  const { data: before } = await admin.from('bookings').select('starts_at').eq('id', booking.id).single()
  await page.goto(`${NAILS_SITE}${booking.path}`)
  await page.getByRole('link', { name: 'Change time' }).click()
  await expect(page.getByRole('heading', { name: 'Change your time' })).toBeVisible()
  // Pick the last open time of the first day with times (any other than its own)
  const time = page.getByRole('button', { name: /^\d{1,2}:\d\d [AP]M$/ }).last()
  await time.click()
  await expectNoHorizontalScroll(page)
  await page.getByRole('button', { name: /^Move to / }).click()
  await expect(page.getByRole('status').filter({ hasText: 'Your new time is saved.' })).toBeVisible()
  const { data: after } = await admin.from('bookings').select('starts_at, status').eq('id', booking.id).single()
  expect(after?.status).toBe('confirmed')
  expect(new Date(after!.starts_at!).getTime()).not.toBe(new Date(before!.starts_at!).getTime())
})

test('moves an appointment that changed while the page was open, once it is read again', async ({ page }, info) => {
  const booking = await appointment(day(info.project.name, 3), 'confirmed')
  await page.goto(`${NAILS_SITE}${booking.path}/reschedule`)
  await expect(page.getByRole('heading', { name: 'Change your time' })).toBeVisible()
  // The business touches the booking meanwhile (its version moves on, it can still be moved)
  await admin.from('bookings').update({ internal_notes: 'e2e: changed meanwhile' }).eq('id', booking.id)
  await page.getByRole('button', { name: /^\d{1,2}:\d\d [AP]M$/ }).last().click()
  await page.getByRole('button', { name: /^Move to / }).click()
  await expect(page.getByRole('alert').filter({ hasText: 'This changed since you opened it.' })).toBeVisible()
  // The page read the booking again: the next try goes through
  await page.getByRole('button', { name: /^\d{1,2}:\d\d [AP]M$/ }).last().click()
  await page.getByRole('button', { name: /^Move to / }).click()
  await expect(page.getByRole('status').filter({ hasText: 'Your new time is saved.' })).toBeVisible()
})
