export const dynamic = 'force-dynamic'

import { getOperatorAccess, requireOperator } from '@/lib/operator-auth'
import { loadOperatorHistory } from '@/lib/platform/activity'
import { listOperators } from '@/lib/platform/operators'
import { env } from '@/lib/env'
import { PLATFORM } from '@/lib/brand'
import { getPlatformSettingsNow } from '@/lib/platform/settings'
import { splitList } from '@/lib/platform/switches'
import { OperatorHistory } from '../_components/OperatorHistory'
import { OperatorsCard } from './OperatorsCard'
import { PricingCard } from './PricingCard'
import { publicPricesNow } from '@/lib/billing/catalog'
import { PlatformSettingsForm } from './PlatformSettingsForm'

/** The platform's operator switches (public.platform_settings), who the operators are, and who changed what. */
export default async function PlatformSettingsPage() {
  const me = await requireOperator('/ops/settings')
  const [access, settings, operators, history, prices] = await Promise.all([
    getOperatorAccess(),
    getPlatformSettingsNow(),
    listOperators(),
    loadOperatorHistory({ businessId: null }),
    publicPricesNow().catch(() => null),
  ])
  return (
    <>
      <PlatformSettingsForm
        settings={settings}
        fallbacks={{
          supportEmail: PLATFORM.email.support,
          googleSignIn: env.googleAuthEnabled(),
          leadAssignees: splitList(env.operatorAssignees()),
          operators: [...operators.permanent, ...operators.added.map((o) => o.email)],
          twilioConfigured: env.twilioConfigured(),
        }}
      />
      <PricingCard prices={prices} />
      <OperatorsCard operators={operators} root={access.status === 'operator' && access.root} me={me} />
      <OperatorHistory entries={history} />
    </>
  )
}
