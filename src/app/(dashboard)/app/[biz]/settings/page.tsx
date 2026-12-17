import { notFound, redirect } from 'next/navigation'
import { allowedFeatures, getBusinessContext } from '@/lib/auth/access'
import { firstAllowedTab, tabFeatures } from '@/components/dashboard/section-tabs'
import { SETTINGS_TABS } from './tabs'

/** Settings has no page of its own: open the first tab this member may use (the one the tab bar shows first). */
export default async function SettingsIndex({ params }: PageProps<'/app/[biz]/settings'>) {
  const { biz } = await params
  const ctx = await getBusinessContext(biz, '/settings')
  const first = firstAllowedTab(SETTINGS_TABS, await allowedFeatures(ctx, tabFeatures(SETTINGS_TABS)))
  if (!first) notFound()
  redirect(`/${biz}/settings${first.path}`)
}
