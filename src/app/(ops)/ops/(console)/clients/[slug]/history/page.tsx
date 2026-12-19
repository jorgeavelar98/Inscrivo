export const dynamic = 'force-dynamic'

import { notFound } from 'next/navigation'
import { requireOperator } from '@/lib/operator-auth'
import { loadOperatorHistory } from '@/lib/platform/activity'
import { createAdminClient } from '@/lib/supabase/admin'
import { maybeOne } from '@/lib/supabase/read'
import { OperatorHistory } from '../../../_components/OperatorHistory'

/** Everything operators changed about one business: its billing moves and its switches. */
export default async function ClientHistoryPage({ params }: PageProps<'/ops/clients/[slug]/history'>) {
  const { slug } = await params
  await requireOperator(`/ops/clients/${slug}/history`)
  const business = await maybeOne(createAdminClient().from('businesses').select('id').eq('slug', slug).maybeSingle(), 'client history')
  if (!business) notFound()
  return <OperatorHistory entries={await loadOperatorHistory({ businessId: business.id, limit: 200 })} title="Changes by operators" />
}
