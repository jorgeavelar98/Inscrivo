import { expect, test as setup } from '@playwright/test'
import type { Json } from '@/lib/db/types'
import { adminClient, localEnv, SEED } from '../db/local'
import { APP, BAKERY_ID, BOOKING_CUSTOMER, E2E_EMAIL_PREFIX, NAILS_ID, ORDER_CUSTOMER, OWNER_STATE } from './helpers'
import { removeFixtures } from './fixtures'

/** A long note, so the detail dialogs scroll and the header has to stay put */
const LONG_NOTE = Array.from({ length: 12 }, (_, i) => `Line ${i + 1}: please keep the box upright, no nuts, extra candles.`).join('\n')

setup('add order and booking fixtures', async () => {
  const admin = adminClient()
  await removeFixtures()

  const customer = async (businessId: string, name: string) => {
    const { data, error } = await admin
      .from('customers')
      .insert({ business_id: businessId, name, email: `${E2E_EMAIL_PREFIX}${businessId.slice(0, 4)}@example.com` })
      .select('id')
      .single()
    if (error) throw error
    return data.id
  }
  const book = async (p: Record<string, unknown>) => {
    const { error } = await admin.rpc('create_booking', { p: p as unknown as Json })
    if (error) throw new Error(`create_booking: ${error.message}`)
  }

  // A pending pickup order on a Wednesday in 2030 (the bakery's 10:00–12:00 window, PST)
  const { data: window, error } = await admin.from('pickup_windows').select('id').eq('business_id', BAKERY_ID).eq('weekday', 3).eq('start_time', '10:00:00').single()
  if (error) throw error
  await book({
    business_id: BAKERY_ID,
    reference: 'E2EORD',
    type: 'preorder',
    status: 'pending',
    customer_id: await customer(BAKERY_ID, ORDER_CUSTOMER),
    pickup_window_id: window.id,
    starts_at: '2030-01-02T18:00:00.000Z',
    ends_at: '2030-01-02T20:00:00.000Z',
    local_date: '2030-01-02',
    quantity: 1,
    customer_notes: LONG_NOTE,
    items_snapshot: [{ itemId: null, name: 'Cupcakes', quantity: 1, options: ['Vanilla'], notes: null }],
    audit: [],
  })

  // A pending appointment on a Monday in 2030
  const { data: staff } = await admin.from('staff').select('id').eq('business_id', NAILS_ID).order('sort').limit(1).single()
  await book({
    business_id: SEED.businessId,
    reference: 'E2EBKG',
    type: 'appointment',
    status: 'pending',
    customer_id: await customer(NAILS_ID, BOOKING_CUSTOMER),
    staff_id: staff!.id,
    starts_at: '2030-01-07T17:00:00.000Z',
    ends_at: '2030-01-07T18:00:00.000Z',
    local_date: '2030-01-07',
    buffer_after_min: 0,
    customer_notes: LONG_NOTE,
    audit: [],
  })
})

setup('sign in as the seeded owner', async ({ page }) => {
  const since = Date.now()
  await page.goto(`${APP}/login`)
  await page.locator('input[type=email]').fill(SEED.ownerEmail)
  await page.locator('button[type=submit]').click()
  const codeInput = page.locator('input[autocomplete=one-time-code]')
  await expect(codeInput).toBeVisible({ timeout: 20_000 })

  const { mailpitUrl } = localEnv()
  let code: string | null = null
  await expect
    .poll(
      async () => {
        const list = (await (await fetch(`${mailpitUrl}/api/v1/messages?limit=10`)).json()) as { messages?: { ID: string; Created: string; To?: { Address: string }[] }[] }
        const message = list.messages?.find((m) => new Date(m.Created).getTime() >= since - 5_000 && m.To?.some((t) => t.Address === SEED.ownerEmail))
        if (!message) return null
        const full = (await (await fetch(`${mailpitUrl}/api/v1/message/${message.ID}`)).json()) as { Text?: string; HTML?: string }
        code = (full.Text || full.HTML || '').match(/\b(\d{6})\b/)?.[1] ?? null
        return code
      },
      { message: 'sign-in code in Mailpit', timeout: 20_000 },
    )
    .not.toBeNull()

  await codeInput.fill(code!)
  await page.locator('button[type=submit]').click()
  await page.waitForURL((url) => !url.pathname.startsWith('/login'), { timeout: 30_000 })
  await page.context().storageState({ path: OWNER_STATE })
})
