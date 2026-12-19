import 'server-only'
import { revalidateTag } from 'next/cache'
import { cachedRead, tags } from '@/lib/cache'
import { getStripe } from '@/lib/payments/stripe'
import { FIXED_PLANS } from './plans'
import type { PublicPrices } from './public-prices'
import { readFixedPrices } from './stripe'

/**
 * The fixed plans' prices for the marketing site, read from Stripe by the same lookup keys the
 * subscription checkout charges, so the page can't show an amount Stripe won't charge. Kept an
 * hour (tag `pricing`; /ops → Settings → Refresh prices expires it at once). A read that fails, or
 * a plan without its monthly price, throws, so nothing wrong is kept; the page then asks visitors
 * to write for prices, and tries again at its next regeneration.
 */
async function readPublicPrices(): Promise<PublicPrices> {
  const handle = getStripe()
  if (!handle) throw new Error('pricing: Stripe is not configured')
  const entries = await Promise.all(
    FIXED_PLANS.map(async (plan) => {
      const prices = await readFixedPrices(handle, plan)
      if (!prices) throw new Error(`pricing: no monthly price for ${plan}`)
      return [plan, { monthlyCents: prices.monthly.cents, setupCents: prices.setup?.cents ?? null }] as const
    }),
  )
  return Object.fromEntries(entries) as PublicPrices
}

const cachedPublicPrices = cachedRead(readPublicPrices, ['public-prices'], { tags: [tags.pricing], revalidate: 3600 })

/** The prices to show, or null when they can't be read now (the page shows "Ask us for pricing"). */
export async function publicPrices(): Promise<PublicPrices | null> {
  try {
    return await cachedPublicPrices()
  } catch (error) {
    console.error('[pricing]', error instanceof Error ? error.message : error)
    return null
  }
}

/** The prices as Stripe has them this moment, for /ops (throws what Stripe says). */
export const publicPricesNow = readPublicPrices

/** Drops the kept prices, so the marketing page reads Stripe again on its next visit. */
export function expirePricing(): void {
  revalidateTag(tags.pricing, { expire: 0 })
}
