'use client'

import { FIXED_PLANS } from '@/lib/billing/plans'
import { planPriceText, type PublicPrices } from '@/lib/billing/public-prices'
import { Button } from '@/components/ui/Button'
import { Card } from '@/components/ui/Card'
import { useOperatorAction } from '../_lib/useOperatorAction'

const NAMES = { basic: 'Basic', standard: 'Standard', pro: 'Pro' } as const
const ERRORS = { prices_unavailable: 'Stripe’s prices couldn’t be read. The website asks visitors to write for prices until they can.' }

/**
 * What the marketing site's pricing shows: Stripe's prices for the fixed plans, read now. Prices
 * change in Stripe; Refresh makes the website read them again at once instead of within the hour.
 */
export function PricingCard({ prices }: { prices: PublicPrices | null }) {
  const { run, pending, running } = useOperatorAction('/api/operator/pricing', ERRORS)
  return (
    <section aria-labelledby="pricing-heading" className="mt-8">
      <h2 id="pricing-heading" className="mb-1 font-bold text-primary">Website prices</h2>
      <p className="mb-3 text-sm text-muted">Read from Stripe, the same prices Subscribe charges. Change them in Stripe, then refresh so the website shows them now.</p>
      <Card className="overflow-hidden">
        <ul data-testid="public-prices">
          {FIXED_PLANS.map((plan) => {
            const text = planPriceText(prices, plan, 'en')
            return (
              <li key={plan} className="flex items-center justify-between gap-3 border-b border-border px-4 py-3 sm:px-6">
                <span className="font-medium text-primary">{NAMES[plan]}</span>
                <span className="text-right text-sm text-muted">
                  {text ? `${text.setup ? `${text.setup} setup · ` : 'No setup fee · '}${text.monthly}/month` : 'Can’t read: shown as “Ask us for pricing”'}
                </span>
              </li>
            )
          })}
        </ul>
        <div className="flex justify-end px-4 py-3 sm:px-6">
          <Button variant="secondary" size="sm" disabled={pending} loading={running === 'refresh'} onClick={() => run({}, { success: 'The website will show these prices', key: 'refresh' })}>
            Refresh prices
          </Button>
        </div>
      </Card>
    </section>
  )
}
