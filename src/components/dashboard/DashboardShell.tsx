'use client'

import type { ReactNode } from 'react'
import { useMessages } from '@/lib/i18n/provider'
import { signOut } from '@/lib/auth/actions'
import { AppShell } from '@/components/ui/AppShell'
import { Icon } from '@/components/ui/Icon'
import type { Vertical } from '@/lib/businesses/model'
import type { AccessVia } from '@/lib/team/rules'
import { fmt } from '@/lib/i18n/locale'
import { PLATFORM } from '@/lib/brand'
import { BusinessSwitcher, type SwitcherBusiness } from './BusinessSwitcher'
import { LanguageSwitch } from './LanguageSwitch'
import { DASHBOARD_NAV } from './nav'

/** The owner dashboard frame. Nav entries arrive pre-filtered (by permission and entitlement) from the server. */
export function DashboardShell({
  business,
  vertical,
  businesses,
  allowedPaths,
  siteUrl,
  via,
  opsUrl,
  children,
}: {
  business: SwitcherBusiness
  vertical: Vertical
  businesses: SwitcherBusiness[]
  allowedPaths: string[]
  siteUrl: string
  /** 'operator' shows the support-mode banner */
  via: AccessVia
  /** The operator console, linked from the banner */
  opsUrl: string
  children: ReactNode
}) {
  const m = useMessages()
  const sections = DASHBOARD_NAV.filter((e) => allowedPaths.includes(e.path)).map((e) => ({
    href: `/${business.slug}${e.path}`,
    label: e.label(m, vertical),
    icon: e.icon,
    exact: e.path === '',
  }))

  return (
    <AppShell
      homeHref={`/${business.slug}`}
      subtitle={m.nav.dashboard}
      navLabel={m.nav.sections}
      sections={sections}
      top={<BusinessSwitcher current={business} businesses={businesses} />}
      banner={
        via === 'operator' && (
          <div role="status" className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 border-b border-warning/30 bg-warning-soft px-4 py-2.5 text-sm text-warning sm:px-6 lg:px-10">
            <span className="flex items-center gap-2">
              <Icon name="lock" className="h-4 w-4 shrink-0" />
              {fmt(m.support.banner, { business: business.name, platform: PLATFORM.name })}
            </span>
            <a href={opsUrl} className="font-semibold underline-offset-2 hover:underline">{m.support.backToOps}</a>
          </div>
        )
      }
      footer={
        <div className="flex items-center gap-3 lg:flex-col lg:items-start">
          <a href={siteUrl} target="_blank" rel="noreferrer" className="inline-flex items-center gap-2 text-sm text-white/70 hover:text-white">
            <Icon name="external" className="h-4 w-4" />
            <span className="max-lg:sr-only">{m.nav.viewSite}</span>
          </a>
          <form action={signOut}>
            <button type="submit" className="inline-flex items-center gap-2 text-sm text-white/70 hover:text-white">
              <Icon name="logout" className="h-4 w-4" />
              <span className="max-lg:sr-only">{m.auth.signOut}</span>
            </button>
          </form>
          <LanguageSwitch tone="light" />
        </div>
      }
    >
      {children}
    </AppShell>
  )
}
