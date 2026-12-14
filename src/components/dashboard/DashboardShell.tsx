'use client'

import type { CSSProperties, ReactNode } from 'react'
import { useMessages } from '@/lib/i18n/provider'
import { signOut } from '@/lib/auth/actions'
import { AppShell } from '@/components/ui/AppShell'
import { Icon } from '@/components/ui/Icon'
import type { Vertical } from '@/lib/businesses/model'
import type { AccessVia } from '@/lib/team/rules'
import { fmt } from '@/lib/i18n/locale'
import { PLATFORM, marketingUrl } from '@/lib/brand'
import { BusinessSwitcher, type SwitcherBusiness } from './BusinessSwitcher'
import { LanguageSwitch } from './LanguageSwitch'
import { DASHBOARD_NAV } from './nav'

/**
 * The owner dashboard frame, presented as the business's own product: its logo, name and colors
 * in the chrome (see src/lib/branding/chrome.ts). Nav entries arrive pre-filtered (by permission
 * and entitlement) from the server.
 */
export function DashboardShell({
  business,
  vertical,
  businesses,
  chromeVars,
  fontsHref,
  showCredit,
  allowedPaths,
  pendingBookings = 0,
  pendingOrders = 0,
  siteUrl,
  via,
  opsUrl,
  children,
}: {
  business: SwitcherBusiness
  vertical: Vertical
  businesses: SwitcherBusiness[]
  /** --chrome-* variables from the business's brand */
  chromeVars: Record<string, string>
  /** Stylesheet for the brand font the name is set in */
  fontsHref: string
  /** "Powered by" in the sidebar; off for white-label plans (removeBadge) */
  showCredit: boolean
  allowedPaths: string[]
  /** Bookings waiting for the business's answer, shown on the Bookings entry */
  pendingBookings?: number
  /** Orders waiting for an answer (the Orders badge) */
  pendingOrders?: number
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
    badge:
      e.path === '/bookings' && pendingBookings ? { count: pendingBookings, label: fmt(m.bookings.pendingCount, { n: pendingBookings }) }
      : e.path === '/orders' && pendingOrders ? { count: pendingOrders, label: fmt(m.orders.pendingCount, { n: pendingOrders }) }
      : undefined,
  }))

  return (
    <>
    <link rel="stylesheet" href={fontsHref} />
    <AppShell
      homeHref={`/${business.slug}`}
      subtitle={m.nav.ownerDashboard}
      navLabel={m.nav.sections}
      sections={sections}
      style={chromeVars as CSSProperties}
      identity={{
        sidebar: <BusinessSwitcher current={business} businesses={businesses} />,
        mobile: <BusinessSwitcher current={business} businesses={businesses} compact />,
      }}
      credit={
        showCredit && (
          <a href={marketingUrl('/')} target="_blank" rel="noreferrer" className="hover:text-chrome-fg">
            {m.common.poweredBy} <span className="font-semibold">{PLATFORM.name}</span>
          </a>
        )
      }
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
          <a href={siteUrl} target="_blank" rel="noreferrer" className="inline-flex items-center gap-2 text-sm text-chrome-fg/70 hover:text-chrome-fg">
            <Icon name="external" className="h-4 w-4" />
            <span className="max-lg:sr-only">{m.nav.viewSite}</span>
          </a>
          <form action={signOut}>
            <button type="submit" className="inline-flex items-center gap-2 text-sm text-chrome-fg/70 hover:text-chrome-fg">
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
    </>
  )
}
