export const dynamic = 'force-dynamic'

import { notFound } from 'next/navigation'
import { requireOperator } from '@/lib/operator-auth'
import { loadBusinessSettingsPanel } from '@/lib/businesses/operator-settings'
import { OperatorHistory } from '../../../_components/OperatorHistory'
import { BusinessSettingsPanel } from './BusinessSettingsPanel'

/** A business's own switches: its plan's features one by one, and whether it is suspended. */
export default async function ClientSettingsPage({ params }: PageProps<'/ops/clients/[slug]/settings'>) {
  const { slug } = await params
  await requireOperator(`/ops/clients/${slug}/settings`)
  const data = await loadBusinessSettingsPanel(slug)
  if (!data) notFound()
  const { history, ...panel } = data
  return (
    <>
      <BusinessSettingsPanel data={panel} />
      <OperatorHistory entries={history.filter((e) => e.action === 'business.settings').slice(0, 20)} title="Recent changes" />
    </>
  )
}
