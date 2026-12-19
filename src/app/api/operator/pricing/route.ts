import { type NextRequest } from 'next/server'
import { readOperatorJson } from '@/lib/operator-api'
import { getOperatorAccess } from '@/lib/operator-auth'
import { expirePricing, publicPricesNow } from '@/lib/billing/catalog'
import { recordOperatorActivity } from '@/lib/platform/activity'

/**
 * Drops the marketing site's kept prices so its next visit reads Stripe again (after a price is
 * changed in Stripe), and answers with what Stripe has now. Logged, with those prices.
 */
export async function POST(request: NextRequest) {
  const parsed = await readOperatorJson(request)
  if ('error' in parsed) return parsed.error
  const access = await getOperatorAccess()
  if (access.status !== 'operator') return Response.json({ error: 'Forbidden' }, { status: 403 })
  expirePricing()
  const prices = await publicPricesNow().catch((error: unknown) => {
    console.error('[pricing] refresh', error instanceof Error ? error.message : error)
    return null
  })
  const read = prices && Object.fromEntries(Object.entries(prices).map(([plan, p]) => [plan, { monthlyCents: p.monthlyCents, setupCents: p.setupCents }]))
  await recordOperatorActivity(null, access.email, 'pricing.refresh', { prices: read })
  if (!prices) return Response.json({ error: 'prices_unavailable' }, { status: 502 })
  return Response.json({ ok: true, prices })
}
