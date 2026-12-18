import { expect, test } from '@playwright/test'
import { adminClient, userIdByEmail } from '../../db/local'
import { APP, expectNoHorizontalScroll } from '../helpers'

/**
 * Settings → Plan on a phone, for each state a business can be in: a demo, an offer to subscribe
 * to, a payment that failed (a countdown in the banner), and a locked account (read-only, with the
 * way out). Each project makes its own business (the two phone projects run side by side) and
 * removes it, so no seeded business changes. The subscribe button really starts Checkout in Stripe's
 * TEST mode (needs the `_TEST` key in the server's env) and checks the browser leaves for it.
 */
const admin = adminClient()
test.describe.configure({ mode: 'serial' })

const DAY = 86_400_000
let BIZ = ''
let SLUG = ''
const planUrl = () => `${APP}/${SLUG}/settings/plan`

async function reset() {
  await admin.from('billing_subscriptions').delete().eq('business_id', BIZ)
  await admin.from('billing_offers').delete().eq('business_id', BIZ)
  await admin.from('billing_customers').delete().eq('business_id', BIZ)
  await admin.from('business_billing').update({ billing_state: 'demo', billing_lapse_at: null, locked_at: null, lockout_days: null, lock_takes_site_down: null }).eq('business_id', BIZ)
}

async function subscribed(status: string, lapseDaysAgo: number | null, locked: boolean) {
  const lapse = lapseDaysAgo === null ? null : new Date(Date.now() - lapseDaysAgo * DAY).toISOString()
  await admin.from('billing_offers').insert({ business_id: BIZ, plan: 'custom', monthly_cents: 4900, setup_cents: null })
  await admin.from('billing_customers').insert({ business_id: BIZ, livemode: false, stripe_customer_id: `cus_e2e_plan_spec_${BIZ.slice(0, 8)}` })
  await admin.from('billing_subscriptions').insert({
    business_id: BIZ, livemode: false, stripe_customer_id: `cus_e2e_plan_spec_${BIZ.slice(0, 8)}`, stripe_subscription_id: `sub_e2e_plan_spec_${BIZ.slice(0, 8)}`, status, plan: 'custom', monthly_cents: 4900, currency: 'usd',
    stripe_created_at: new Date(Date.now() - 40 * DAY).toISOString(), current_period_end: new Date(Date.now() + 5 * DAY).toISOString(), lapse_since: lapse, stripe_synced_at: new Date().toISOString(),
    reconcile_after: new Date(Date.now() + 365 * DAY).toISOString(),
  })
  await admin.from('business_billing').update({ billing_state: 'subscribed', billing_lapse_at: lapse, locked_at: locked ? new Date().toISOString() : null }).eq('business_id', BIZ)
}

test.beforeAll(async ({}, testInfo) => {
  BIZ = crypto.randomUUID()
  SLUG = `plan-spec-${testInfo.project.name}-${Date.now().toString(36)}`
  const { error } = await admin.from('businesses').insert({ id: BIZ, slug: SLUG, name: 'Plan Spec Bakery', vertical: 'services', timezone: 'America/Los_Angeles' })
  if (error) throw new Error(error.message)
  const ownerId = (await userIdByEmail('owner@example.com'))!
  await admin.from('business_members').insert({ business_id: BIZ, user_id: ownerId, role: 'owner', status: 'active' })
})
/** SHOTS=<dir> saves a screenshot of each state, for looking at the design */
async function shot(page: import('@playwright/test').Page, name: string, testInfo: import('@playwright/test').TestInfo) {
  if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/${name}-${testInfo.project.name}.png`, fullPage: true })
}

test.beforeEach(reset)
test.afterAll(async () => {
  if (BIZ) await admin.from('businesses').delete().eq('id', BIZ)
})

test('a demo business sees it is a demo, with nothing to pay', async ({ page }) => {
  await page.goto(planUrl())
  await expect(page.getByRole('heading', { name: 'Your plan' })).toBeVisible()
  await expect(page.getByText('Demo', { exact: true })).toBeVisible()
  await expect(page.getByText('contact us and we', { exact: false })).toBeVisible()
  await expect(page.getByRole('button', { name: 'Subscribe' })).toHaveCount(0)
  await expectNoHorizontalScroll(page)
})

async function offer() {
  await admin.from('billing_offers').insert({ business_id: BIZ, plan: 'custom', monthly_cents: 4900, setup_cents: 15000 })
  await admin.from('business_billing').update({ billing_state: 'offered' }).eq('business_id', BIZ)
}

test('an offered custom plan shows what will be charged', async ({ page }, testInfo) => {
  await offer()
  await page.goto(planUrl())
  await expect(page.getByText('Custom · $49 / month')).toBeVisible()
  await expect(page.getByText('+ $150 setup, once')).toBeVisible()
  await expect(page.getByText('Ready to subscribe')).toBeVisible()
  await expect(page.getByRole('button', { name: 'Subscribe' })).toBeVisible()
  await expectNoHorizontalScroll(page)
  await shot(page, 'offered', testInfo)
})

test('Subscribe leaves for Stripe Checkout, and Back doesn’t leave the button spinning', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== 'phone-390', 'one Checkout session per run')
  await offer()
  await page.goto(planUrl())
  await page.getByRole('button', { name: 'Subscribe' }).click()
  await page.waitForURL(/checkout\.stripe\.com/, { timeout: 30_000 })
  // Back from Stripe: the button isn't left spinning
  await page.goBack()
  await expect(page.getByRole('button', { name: 'Subscribe' })).toBeEnabled()
  const { data } = await admin.from('billing_customers').select('stripe_customer_id').eq('business_id', BIZ).eq('livemode', false).single()
  expect(data?.stripe_customer_id).toMatch(/^cus_/)
})

test('an active subscription shows its renewal and Manage billing, and no cancel', async ({ page }) => {
  await subscribed('active', null, false)
  await page.goto(planUrl())
  await expect(page.getByText('Active', { exact: true })).toBeVisible()
  await expect(page.getByText('Renews on')).toBeVisible()
  await expect(page.getByRole('button', { name: 'Manage billing' })).toBeVisible()
  await expect(page.getByText('To cancel your subscription, contact us at')).toBeVisible()
  await expect(page.getByRole('button', { name: /cancel/i })).toHaveCount(0)
  await expect(page.getByText('Account locked')).toHaveCount(0)
  await expectNoHorizontalScroll(page)
})

test('a failed payment shows a countdown on every page and the way to fix it', async ({ page }, testInfo) => {
  await subscribed('past_due', 3, false)
  await page.goto(`${APP}/${SLUG}/hours`)
  await expect(page.getByText(/Payment failed: 11 days left to update your card/)).toBeVisible()
  await expectNoHorizontalScroll(page)
  await page.getByRole('link', { name: 'Update payment' }).click()
  await expect(page.getByText('Your last payment failed')).toBeVisible()
  // An open subscription is fixed with the card, never paid a second time: no offer, no Subscribe
  await expect(page.getByText('Custom · $49 / month')).toHaveCount(0)
  await expect(page.getByText(/^Renews on/)).toHaveCount(0)
  await expect(page.getByText('Payment failed', { exact: true })).toBeVisible()
  await expect(page.getByRole('button', { name: 'Update payment' })).toBeVisible()
  await expectNoHorizontalScroll(page)
  await shot(page, 'failed', testInfo)
})

// Every countdown is worded by why it runs, on every page and in Settings → Plan, with the way to
// act on that reason (a paused subscription is a trial that ended without a card)
test('a trial that ended without a card asks for a card, on every page and in the plan', async ({ page }, testInfo) => {
  await subscribed('paused', 3, false)
  await page.goto(`${APP}/${SLUG}/hours`)
  await expect(page.getByText('Trial ended: 11 days left to add a card.')).toBeVisible()
  await expect(page.getByText(/Payment failed/)).toHaveCount(0)
  await expectNoHorizontalScroll(page)
  await page.getByRole('link', { name: 'Add a card' }).click()
  await expect(page.getByText('Your trial has ended')).toBeVisible()
  await expect(page.getByText('Add a card within 11 days to keep taking bookings and card deposits.')).toBeVisible()
  await expect(page.getByRole('button', { name: 'Add a card' })).toBeVisible()
  // A paused subscription renews nothing until a card is added
  await expect(page.getByText(/^Renews on/)).toHaveCount(0)
  await expectNoHorizontalScroll(page)
  await shot(page, 'trial-ended', testInfo)
})

test('an ended subscription asks to subscribe again, not to update a card', async ({ page }, testInfo) => {
  await subscribed('canceled', 3, false)
  await page.goto(`${APP}/${SLUG}/hours`)
  await expect(page.getByText('Subscription ended: 11 days left to subscribe again.')).toBeVisible()
  await expectNoHorizontalScroll(page)
  await page.getByRole('link', { name: 'Subscribe again' }).click()
  await expect(page.getByText('Subscribe again within 11 days to keep taking bookings and card deposits.')).toBeVisible()
  await expect(page.getByRole('button', { name: 'Update payment' })).toHaveCount(0)
  // The review's finding: the ended subscription hid the offer, so Subscribe was shown with no price
  await expect(page.getByText('Custom · $49 / month')).toBeVisible()
  await expect(page.getByRole('button', { name: 'Subscribe' })).toBeVisible()
  await expectNoHorizontalScroll(page)
  await shot(page, 'ended', testInfo)
})

test('a locked account stays readable, says so everywhere, and keeps the way to pay', async ({ page }, testInfo) => {
  await subscribed('past_due', 20, true)
  await page.goto(`${APP}/${SLUG}/hours`)
  await expect(page.getByText('Account locked: pay the subscription to unlock.')).toBeVisible()
  // Read-only, not empty: the page itself still opens
  await expect(page.getByText('Page not found')).toHaveCount(0)
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible()
  await expectNoHorizontalScroll(page)
  await page.getByRole('link', { name: 'Update payment' }).first().click()
  await expect(page.getByText('Your account is locked')).toBeVisible()
  await expect(page.getByRole('button', { name: 'Update payment' })).toBeVisible()
  await expectNoHorizontalScroll(page)
  await shot(page, 'locked', testInfo)
})
