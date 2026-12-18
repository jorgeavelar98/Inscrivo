import { expect, type Page } from '@playwright/test'

/** Where the setup project saves the seeded owner's signed-in session */
export const OWNER_STATE = 'tests/e2e/.auth/owner.json'

export const APP = 'http://app.localhost:3000'
export const NAILS = 'test-nails'
export const BAKERY = 'test-bakery'
export const BAKERY_ID = '44444444-4444-4444-8444-444444444444'
export const NAILS_ID = '22222222-2222-4222-8222-222222222222'

/** Fixture customers made by the setup project; teardown deletes everything under this prefix */
export const E2E_EMAIL_PREFIX = 'e2e.fixture.'
export const ORDER_CUSTOMER = 'E2E Order Customer'
export const BOOKING_CUSTOMER = 'E2E Booking Customer'

/** The page must not scroll sideways: nothing wider than the viewport */
export async function expectNoHorizontalScroll(page: Page) {
  const { scrollWidth, clientWidth } = await page.evaluate(() => ({
    scrollWidth: document.documentElement.scrollWidth,
    clientWidth: document.documentElement.clientWidth,
  }))
  expect(scrollWidth, 'page is wider than the viewport').toBeLessThanOrEqual(clientWidth)
}

export function openDialog(page: Page) {
  return page.locator('dialog[open]')
}

/** Wait until a closed dialog has stepped back off its history entry (it does so on the next tick) */
export async function dialogHistoryGone(page: Page) {
  await expect.poll(() => page.evaluate(() => (history.state as { __dialog?: string } | null)?.__dialog ?? null)).toBeNull()
}

/** The 6-digit code Mailpit received for `address` since `since` (sign-in and booking codes) */
/** `slack` is how long before `since` a message still counts (the clocks of Mailpit and the test can differ a little) */
export async function mailpitCode(mailpitUrl: string, address: string, since: number, slack = 5_000): Promise<string> {
  let code: string | null = null
  await expect
    .poll(
      async () => {
        const list = (await (await fetch(`${mailpitUrl}/api/v1/messages?limit=20`)).json()) as { messages?: { ID: string; Created: string; To?: { Address: string }[] }[] }
        const message = list.messages?.find((m) => new Date(m.Created).getTime() >= since - slack && m.To?.some((t) => t.Address === address))
        if (!message) return null
        const full = (await (await fetch(`${mailpitUrl}/api/v1/message/${message.ID}`)).json()) as { Text?: string; HTML?: string }
        code = (full.Text || full.HTML || '').match(/\b(\d{6})\b/)?.[1] ?? null
        return code
      },
      { message: `code for ${address} in Mailpit`, timeout: 20_000 },
    )
    .not.toBeNull()
  return code!
}
