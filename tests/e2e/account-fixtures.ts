import type { Page } from '@playwright/test'
import { expect } from '@playwright/test'
import type { Json } from '@/lib/db/types'
import { adminClient, localEnv } from '../db/local'
import { E2E_EMAIL_PREFIX, NAILS_ID, mailpitCode } from './helpers'

export const NAILS_SITE = 'http://test-nails.localhost:3000'

/**
 * A customer of test-nails with an upcoming and a past appointment, for /account. Fixture
 * customers are removed by teardown with their bookings.
 */
export async function accountCustomer(startsAt: Date): Promise<{ email: string; upcoming: string; past: string }> {
  const admin = adminClient()
  const email = `${E2E_EMAIL_PREFIX}account.${Math.random().toString(36).slice(2, 10)}@example.com`
  const { data: customer, error } = await admin.from('customers').insert({ business_id: NAILS_ID, name: 'E2E Account Customer', email }).select('id').single()
  if (error) throw error
  const { data: staff } = await admin.from('staff').select('id').eq('business_id', NAILS_ID).order('sort').limit(1).single()
  const book = async (start: Date, status: string) => {
    for (let i = 0; i < 24; i++) {
      const s = new Date(start.getTime() + i * 15 * 60_000)
      const reference = `E2A${Math.random().toString(36).slice(2, 7).toUpperCase()}`
      const { error: bookError } = await admin.rpc('create_booking', {
        p: {
          business_id: NAILS_ID, reference, type: 'appointment', status, customer_id: customer.id, staff_id: staff!.id,
          starts_at: s.toISOString(), ends_at: new Date(s.getTime() + 15 * 60_000).toISOString(), local_date: s.toISOString().slice(0, 10),
          buffer_after_min: 0, audit: [], items_snapshot: [{ itemId: null, name: 'E2E Manicure', quantity: 1, options: [], notes: null }],
        } as unknown as Json,
      })
      if (!bookError) return reference
      if (!bookError.message.includes('SLOT_TAKEN')) throw new Error(`create_booking: ${bookError.message}`)
    }
    throw new Error('no free time')
  }
  const upcoming = await book(startsAt, 'confirmed')
  const past = await book(new Date(Date.UTC(2026, 0, 5, 17)), 'confirmed')
  await admin.from('bookings').update({ status: 'completed' }).eq('reference', past).eq('business_id', NAILS_ID)
  return { email, upcoming, past }
}

/** Signs in on /account with the emailed code */
export async function signInToAccount(page: Page, email: string) {
  await page.goto(`${NAILS_SITE}/account`)
  const since = Date.now()
  await page.locator('#book-destination').fill(email)
  await page.getByRole('button', { name: 'Send code' }).click()
  await page.locator('#book-code').fill(await mailpitCode(localEnv().mailpitUrl, email, since))
  await page.getByRole('button', { name: 'Verify' }).click()
  await expect(page.getByText(`Signed in as ${email}`)).toBeVisible()
}
