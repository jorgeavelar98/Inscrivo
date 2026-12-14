'use client'

import { useMessages } from '@/lib/i18n/provider'
import { SectionTabs } from '@/components/dashboard/SectionTabs'

/** Sub-navigation of Settings. Plan, calendar feeds and the like join Team here later. */
export function SettingsTabs({ slug }: { slug: string }) {
  const m = useMessages()
  return (
    <SectionTabs
      base={`/${slug}/settings`}
      label={m.settings.title}
      tabs={[
        { path: '/booking', label: m.nav.bookingSettings },
        { path: '/team', label: m.settings.tabTeam },
      ]}
    />
  )
}
