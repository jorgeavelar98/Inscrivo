import { supportEmail } from '@/lib/platform/settings'
import { getFeatureContext } from '@/lib/auth/access'
import { loadPlanPage } from '@/lib/billing/plan-page'
import { PlanView } from './PlanView'

export default async function PlanPage({ params, searchParams }: PageProps<'/app/[biz]/settings/plan'>) {
  const { biz } = await params
  const { subscribed } = await searchParams
  const ctx = await getFeatureContext(biz, '/settings/plan', 'plan')
  const data = await loadPlanPage(ctx)
  return <PlanView businessId={ctx.business.id} businessName={ctx.business.name} data={data} supportEmail={await supportEmail()} justSubscribed={subscribed === '1'} operator={ctx.via === 'operator'} />
}
