import { expect, test, type Page } from '@playwright/test'
import { adminClient, localEnv } from '../../db/local'
import { expectNoHorizontalScroll, mailpitCode } from '../helpers'

/**
 * The operator's billing screens on a phone: the Billing column in Clients, one business's billing
 * page (offer, limits, fee) and the platform settings. /ops needs a signed-in operator, and the
 * seeded owner is not one in the usual dev server, so these run only against a server started with
 * OPERATOR_EMAILS=owner@example.com: set OPS_URL to it (e.g. http://localhost:3100) and run
 * `OPS_URL=http://localhost:3100 npx playwright test ops-billing`. Without OPS_URL they skip.
 * Each project makes its own business and removes it; the platform settings are put back.
 */
const OPS = process.env.OPS_URL ?? ''
const admin = adminClient()
test.skip(!OPS, 'set OPS_URL to a dev server whose OPERATOR_EMAILS includes owner@example.com')
test.use({ storageState: { cookies: [], origins: [] } })
test.describe.configure({ mode: 'serial' })

let BIZ = ''
let SLUG = ''
let platformBefore: { lockout_days: number; lock_takes_site_down: boolean; stripe_tax: boolean; billing_livemode: boolean } | null = null

async function signIn(page: Page) {
  await page.goto(`${OPS}/ops/login?next=/ops`)
  // The sign-in code that setup emailed to the same address moments ago must not count
  const since = Date.now()
  await page.getByLabel(/email/i).first().fill('owner@example.com')
  await page.getByRole('button', { name: 'Email me a sign-in link' }).click()
  await page.getByLabel('6-digit code').fill(await mailpitCode(localEnv().mailpitUrl, 'owner@example.com', since, 0))
  await page.getByRole('button', { name: 'Verify code' }).click()
  await expect(page).toHaveURL(`${OPS}/ops`)
}

async function shot(page: Page, name: string, testInfo: import('@playwright/test').TestInfo) {
  if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/${name}-${testInfo.project.name}.png`, fullPage: true })
}

test.beforeAll(async ({}, testInfo) => {
  if (!OPS) return
  BIZ = crypto.randomUUID()
  SLUG = `ops-spec-${testInfo.project.name}-${Date.now().toString(36)}`
  const { error } = await admin.from('businesses').insert({ id: BIZ, slug: SLUG, name: 'Ops Spec Bakery', vertical: 'services', timezone: 'America/Los_Angeles' })
  if (error) throw new Error(error.message)
  platformBefore = (await admin.from('platform_settings').select('lockout_days, lock_takes_site_down, stripe_tax, billing_livemode').single()).data
})

test.afterAll(async () => {
  if (BIZ) await admin.from('businesses').delete().eq('id', BIZ)
  if (platformBefore) await admin.from('platform_settings').update(platformBefore).eq('id', true)
})

test('the Clients list shows each business’s billing and links to its page', async ({ page }, testInfo) => {
  await signIn(page)
  await page.goto(`${OPS}/ops`)
  await expect(page.getByText('Ops Spec Bakery').first()).toBeVisible()
  await expect(page.getByRole('link', { name: 'Billing' }).first()).toBeVisible()
  await expectNoHorizontalScroll(page)
  await shot(page, 'ops-clients', testInfo)
})

test('the operator makes a custom offer, sets the fee and lockout days from one page', async ({ page }, testInfo) => {
  await signIn(page)
  await page.goto(`${OPS}/ops/billing/${SLUG}`)
  await expect(page.getByRole('heading', { name: 'Ops Spec Bakery' })).toBeVisible()
  await expectNoHorizontalScroll(page)

  await page.getByLabel('Monthly amount').fill('49')
  await page.getByLabel('Setup fee').fill('150')
  await page.getByRole('button', { name: 'Make offer' }).click()
  await expect(page.getByText('Offer saved')).toBeVisible()
  await expect.poll(async () => (await admin.from('billing_offers').select('plan, monthly_cents, setup_cents').eq('business_id', BIZ).maybeSingle()).data).toEqual({ plan: 'custom', monthly_cents: 4900, setup_cents: 15000 })
  await expect(page.getByText('Current offer: Custom · $49/mo · $150 setup')).toBeVisible()

  await page.getByLabel('Card deposit fee (%)').fill('2.5')
  await page.getByRole('button', { name: 'Save fee' }).click()
  await expect(page.getByText('Fee saved')).toBeVisible()
  await page.getByLabel('Lockout days').fill('20')
  await page.getByRole('button', { name: 'Save days' }).click()
  await expect(page.getByText('Lockout days saved')).toBeVisible()
  await expect.poll(async () => (await admin.from('business_billing').select('deposit_fee_bps, lockout_days, billing_state').eq('business_id', BIZ).single()).data).toEqual({ deposit_fee_bps: 250, lockout_days: 20, billing_state: 'offered' })
  await expectNoHorizontalScroll(page)
  await shot(page, 'ops-billing', testInfo)

  // An amount that is not a fee is refused in the form, not sent
  await page.getByLabel('Card deposit fee (%)').fill('40')
  await expect(page.getByRole('button', { name: 'Save fee' })).toBeDisabled()
  // Mark it comped, then back to demo: an offer stays until removed
  await page.getByRole('button', { name: 'Mark comped' }).click()
  await expect(page.getByText('Marked comped')).toBeVisible()
  await page.getByRole('button', { name: 'Back to demo' }).click()
  await expect(page.getByText('Back to demo').first()).toBeVisible()
})

test('platform settings change the defaults and show the mode', async ({ page }, testInfo) => {
  await signIn(page)
  await page.goto(`${OPS}/ops/settings`)
  await expect(page.getByRole('heading', { name: 'Platform settings' })).toBeVisible()
  await page.locator('#lockout').fill('10')
  await page.getByRole('button', { name: 'Save' }).click()
  await expect(page.getByText('Saved')).toBeVisible()
  await expect.poll(async () => (await admin.from('platform_settings').select('lockout_days').single()).data?.lockout_days).toBe(10)
  await expectNoHorizontalScroll(page)
  await shot(page, 'ops-settings', testInfo)
})
