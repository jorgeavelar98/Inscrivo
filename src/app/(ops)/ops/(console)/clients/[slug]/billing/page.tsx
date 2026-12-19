export const dynamic = 'force-dynamic'

import { notFound } from 'next/navigation'
import { requireOperator } from '@/lib/operator-auth'
import { loadBillingPanel, stripeSubscriptionUrl } from '@/lib/billing/operator-data'
import { BillingPanel } from './BillingPanel'

/** One business's billing, for the operator: its offer, subscription, lock and fee (src/lib/billing/operator.ts does the changes). */
export default async function ClientBillingPage({ params }: PageProps<'/ops/clients/[slug]/billing'>) {
  const { slug } = await params
  await requireOperator(`/ops/clients/${slug}/billing`)
  const data = await loadBillingPanel(slug)
  if (!data) notFound()
  const links = Object.fromEntries(data.subscriptions.map((s) => [s.id, stripeSubscriptionUrl(s.id, data.livemode)]))
  return <BillingPanel data={data} links={links} />
}
