'use client'

import { useMessages } from '@/lib/i18n/provider'
import { SectionTabs } from '@/components/dashboard/SectionTabs'

/** Sub-navigation of Settings. Plan and the like join here later. */
export function SettingsTabs({ slug, showBooking, showCalendar }: { slug: string; showBooking: boolean; showCalendar: boolean }) {
  const m = useMessages()
  return (
    <SectionTabs
      base={`/${slug}/settings`}
      label={m.settings.title}
      tabs={[
        ...(showBooking ? [{ path: '/booking', label: m.nav.bookingSettings }] : []),
        { path: '/team', label: m.settings.tabTeam },
        ...(showCalendar ? [{ path: '/calendar', label: m.settings.tabCalendar }] : []),
      ]}
    />
  )
}
