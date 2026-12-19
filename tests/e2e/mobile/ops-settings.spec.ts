import { expect, type Page, type TestInfo } from '@playwright/test'
import { adminClient } from '../../db/local'
import { expectNoHorizontalScroll } from '../helpers'
import { OPS, opsTest as test } from '../ops'

/**
 * Phase 9's control center on a phone: the console's bottom tab bar (no sideways scroll), a
 * platform switch saved with its history line, one business's Settings tab (a feature turned off
 * after a confirmation that says what it strands, then back to the plan, with its history), the
 * operators list (add, then remove after a confirmation), and the website prices card. A field is
 * blurred before a tap: the tab bar hides while typing, and a test phone has no keyboard in its place. Like
 * ops-billing, it runs only against a server whose OPERATOR_EMAILS includes owner@example.com:
 * `OPS_URL=http://localhost:3100 npx playwright test ops-settings`. Everything it changes is put back.
 */
const admin = adminClient()
const ADDED = 'ops-spec-added@example.com'
test.skip(!OPS, 'set OPS_URL to a dev server whose OPERATOR_EMAILS includes owner@example.com')
test.describe.configure({ mode: 'serial' })

let BIZ = ''
let SLUG = ''
let supportBefore: string | null = null

async function shot(page: Page, name: string, testInfo: TestInfo) {
  if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/${name}-${testInfo.project.name}.png`, fullPage: true })
}

test.beforeAll(async ({}, testInfo) => {
  if (!OPS) return
  BIZ = crypto.randomUUID()
  SLUG = `ops-set-${testInfo.project.name}-${Date.now().toString(36)}`
  const { error } = await admin.from('businesses').insert({ id: BIZ, slug: SLUG, name: 'Ops Settings Salon', vertical: 'services', timezone: 'America/Los_Angeles', plan: 'standard', status: 'active' })
  if (error) throw new Error(error.message)
  supportBefore = (await admin.from('platform_settings').select('support_email').single()).data?.support_email ?? null
})

test.afterAll(async () => {
  if (!OPS) return
  if (BIZ) await admin.from('businesses').delete().eq('id', BIZ)
  await admin.from('platform_settings').update({ support_email: supportBefore }).eq('id', true)
  await admin.from('operators').delete().eq('email', ADDED)
  await admin.from('platform_activity').delete().eq('actor_email', 'owner@example.com').is('business_id', null)
})

test('the console’s tabs sit at the bottom of a phone, and nothing scrolls sideways', async ({ page }, testInfo) => {
  await page.goto(`${OPS}/ops`)
  const tabs = page.getByRole('navigation').filter({ has: page.getByRole('link', { name: 'Settings' }) }).last()
  for (const name of ['Clients', 'Leads', 'Onboard', 'Settings']) await expect(tabs.getByRole('link', { name })).toBeVisible()
  await expectNoHorizontalScroll(page)
  await tabs.getByRole('link', { name: 'Settings' }).click()
  await expect(page).toHaveURL(`${OPS}/ops/settings`)
  await expect(page.getByRole('heading', { name: 'Platform settings' })).toBeVisible()
  await expectNoHorizontalScroll(page)
  await shot(page, 'ops-console-settings', testInfo)
})

test('a platform switch saves, says what is in use, and shows in the history', async ({ page }, testInfo) => {
  await page.goto(`${OPS}/ops/settings`)
  await page.getByLabel('Support email', { exact: true }).fill('Help@Example.com')
  await page.getByLabel('Support email', { exact: true }).blur()
  await page.getByRole('button', { name: 'Save support email' }).click()
  await expect(page.getByText('Saved', { exact: true })).toBeVisible()
  await expect.poll(async () => (await admin.from('platform_settings').select('support_email').single()).data?.support_email).toBe('help@example.com')
  const history = page.getByTestId('operator-history')
  await expect(history.getByRole('listitem').filter({ hasText: /Support email: Not set.*help@example\.com/ }).first()).toBeVisible()
  // The prices card is there whether or not Stripe can be read here
  await expect(page.getByRole('heading', { name: 'Website prices' })).toBeVisible()
  await expect(page.getByTestId('public-prices').getByRole('listitem')).toHaveCount(3)
  await expectNoHorizontalScroll(page)
  await shot(page, 'ops-platform-switch', testInfo)
})

test('a business’s feature goes off after a confirmation saying what it strands, and back to the plan', async ({ page }, testInfo) => {
  await page.goto(`${OPS}/ops/clients/${SLUG}`)
  await expect(page).toHaveURL(`${OPS}/ops/clients/${SLUG}/billing`)
  await page.locator(`a[href="/ops/clients/${SLUG}/settings"]`).first().click()
  await expect(page).toHaveURL(`${OPS}/ops/clients/${SLUG}/settings`)
  const booking = page.getByTestId('feature-booking')
  await expect(booking.getByText('On', { exact: true }).first()).toBeVisible()
  await expectNoHorizontalScroll(page)
  await shot(page, 'ops-business-settings', testInfo)

  await booking.getByText('Off', { exact: true }).last().click()
  const dialog = page.getByRole('dialog')
  await expect(dialog.getByText('Turn off booking and preorders for Ops Settings Salon?')).toBeVisible()
  await expect(dialog.getByText(/Nothing is waiting on it right now\./)).toBeVisible()
  await shot(page, 'ops-business-confirm', testInfo)
  await dialog.getByRole('button', { name: 'Turn off' }).click()
  await expect(page.getByText('Booking and preorders off')).toBeVisible()
  await expect.poll(async () => (await admin.from('businesses').select('entitlements').eq('id', BIZ).single()).data?.entitlements).toMatchObject({ booking: false })
  await expect(page.getByTestId('operator-history').getByRole('listitem').filter({ hasText: /Booking and preorders: Default.*Off/ }).first()).toBeVisible()

  await booking.getByText('Plan (on)').click()
  await expect.poll(async () => (await admin.from('businesses').select('entitlements').eq('id', BIZ).single()).data?.entitlements).not.toHaveProperty('booking')
  await page.locator(`a[href="/ops/clients/${SLUG}/history"]`).first().click()
  await expect(page.getByTestId('operator-history').getByRole('listitem').filter({ hasText: /Booking and preorders: Off.*Default/ }).first()).toBeVisible()
  await expectNoHorizontalScroll(page)
  await shot(page, 'ops-business-history', testInfo)
})

test('a permanent operator adds another, who shows in the list, then removes them', async ({ page }, testInfo) => {
  await page.goto(`${OPS}/ops/settings`)
  const list = page.getByTestId('operators')
  await expect(list.getByText('owner@example.com')).toBeVisible()
  await page.getByLabel('Email of the operator to add').fill(ADDED)
  await page.getByLabel('Email of the operator to add').blur()
  await page.getByRole('button', { name: 'Add operator' }).click()
  await expect(page.getByText('Operator added')).toBeVisible()
  await expect(list.getByText(ADDED)).toBeVisible()
  await expectNoHorizontalScroll(page)
  await shot(page, 'ops-operators', testInfo)

  await list.getByRole('listitem').filter({ hasText: ADDED }).getByRole('button', { name: 'Remove' }).click()
  await page.getByRole('dialog').getByRole('button', { name: 'Remove' }).click()
  await expect(page.getByText('Operator removed')).toBeVisible()
  await expect(list.getByText(ADDED)).toHaveCount(0)
  await expect(page.getByTestId('operator-history').getByText(ADDED).first()).toBeVisible()
})
