export const dynamic = 'force-dynamic'

import { requireOperator } from '@/lib/operator-auth'
import { OnboardClient } from './OnboardClient'

export default async function OnboardPage() {
  await requireOperator('/ops/onboard')
  return <OnboardClient />
}
