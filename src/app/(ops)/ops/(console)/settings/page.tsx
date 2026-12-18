export const dynamic = 'force-dynamic'

import { requireOperator } from '@/lib/operator-auth'
import { getPlatformSettingsNow } from '@/lib/platform/settings'
import { PlatformSettingsForm } from './PlatformSettingsForm'

/** The platform's operator switches (public.platform_settings). Phase 9's control center grows this page. */
export default async function PlatformSettingsPage() {
  await requireOperator('/ops/settings')
  return <PlatformSettingsForm settings={await getPlatformSettingsNow()} />
}
