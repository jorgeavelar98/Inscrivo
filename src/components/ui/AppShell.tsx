'use client'

import Link from 'next/link'
import { usePathname } from 'next/navigation'
import type { CSSProperties, ReactNode } from 'react'
import { visiblePath } from '@/lib/routing'
import { cx } from './cx'
import { Icon, type IconName } from './Icon'
import { Wordmark } from './Wordmark'

export interface ShellSection {
  href: string
  label: string
  icon: IconName
  /** Match only this exact path (for a section whose href prefixes the others) */
  exact?: boolean
  /** A count that needs attention (e.g. bookings waiting for an answer) */
  badge?: { count: number; label: string }
}

function NavBadge({ badge }: { badge?: ShellSection['badge'] }) {
  if (!badge?.count) return null
  return (
    <span className="ml-auto inline-flex min-w-5 items-center justify-center rounded-full bg-chrome-accent px-1.5 text-xs font-bold text-chrome-accent-fg" aria-label={badge.label}>
      {badge.count > 99 ? '99+' : badge.count}
    </span>
  )
}

function isActive(pathname: string, s: ShellSection): boolean {
  const path = visiblePath(pathname)
  if (s.exact) return path === s.href
  return path === s.href || path.startsWith(`${s.href}/`)
}

/**
 * The app frame shared by the owner dashboard and the operator pages: a fixed sidebar on large
 * screens, a top bar with scrollable section links on small ones. Its colors are the `chrome`
 * tokens: the platform's forest and gold by default, the business's brand in the dashboard.
 */
export function AppShell({
  homeHref,
  subtitle,
  sections,
  navLabel,
  identity,
  footer,
  credit,
  banner,
  style,
  children,
}: {
  homeHref: string
  subtitle: ReactNode
  sections: ShellSection[]
  navLabel: string
  /** Replaces the platform wordmark, e.g. with the business's logo and switcher */
  identity?: { sidebar: ReactNode; mobile: ReactNode }
  /** Bottom of the sidebar / right of the mobile bar */
  footer?: ReactNode
  /** A small line under the sidebar footer (large screens only) */
  credit?: ReactNode
  /** A strip above the page content, e.g. a support-mode or billing notice */
  banner?: ReactNode
  /** Sets the --chrome-* variables */
  style?: CSSProperties
  children: ReactNode
}) {
  const pathname = usePathname()

  return (
    <div style={style} className="min-h-screen flex-1 bg-surface">
      <aside className="fixed inset-y-0 left-0 z-40 hidden w-64 flex-col overflow-hidden bg-chrome text-chrome-fg lg:flex print:hidden">
        <div aria-hidden="true" className="pointer-events-none absolute -right-24 -top-24 h-64 w-64 rounded-full bg-chrome-accent/20 blur-3xl" />
        <div aria-hidden="true" className="pointer-events-none absolute -bottom-32 -left-20 h-64 w-64 rounded-full bg-chrome-accent/10 blur-3xl" />

        <div className="relative px-4 pb-5 pt-6">
          {identity ? (
            identity.sidebar
          ) : (
            <Link href={homeHref} className="ml-2 inline-block rounded focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-chrome-accent">
              <Wordmark tone="light" className="text-2xl" />
            </Link>
          )}
          <p className="ml-2 mt-2 text-xs font-semibold uppercase tracking-widest text-chrome-fg/65">{subtitle}</p>
        </div>

        <nav aria-label={navLabel} className="relative flex-1 overflow-y-auto px-3">
          <ul className="space-y-1">
            {sections.map((s) => {
              const active = isActive(pathname, s)
              return (
                <li key={s.href}>
                  <Link
                    href={s.href}
                    aria-current={active ? 'page' : undefined}
                    className={cx(
                      'relative flex items-center gap-3 rounded-xl px-3 py-2.5 text-sm font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-chrome-accent',
                      active ? 'bg-chrome-fg/10 text-chrome-fg' : 'text-chrome-fg/70 hover:bg-chrome-fg/5 hover:text-chrome-fg',
                    )}
                  >
                    {active && <span aria-hidden="true" className="absolute left-0 top-1/2 h-5 w-1 -translate-y-1/2 rounded-r-full bg-chrome-accent" />}
                    <Icon name={s.icon} className={cx('h-5 w-5', active ? 'text-chrome-accent' : 'text-chrome-fg/60')} />
                    {s.label}
                    <NavBadge badge={s.badge} />
                  </Link>
                </li>
              )
            })}
          </ul>
        </nav>

        {(footer || credit) && (
          <div className="relative border-t border-chrome-fg/10 px-6 py-5">
            {footer}
            {credit && <div className={cx('text-xs text-chrome-fg/55', Boolean(footer) && 'mt-4')}>{credit}</div>}
          </div>
        )}
      </aside>

      <header className="sticky top-0 z-40 bg-chrome text-chrome-fg shadow-lg shadow-black/10 lg:hidden print:hidden">
        <div className="flex h-14 items-center justify-between gap-3 px-4 sm:px-6">
          {identity ? (
            <div className="min-w-0 flex-1">{identity.mobile}</div>
          ) : (
            <Link href={homeHref} className="flex min-w-0 items-baseline gap-2">
              <Wordmark tone="light" />
              <span className="truncate text-xs font-semibold uppercase tracking-widest text-chrome-fg/65">{subtitle}</span>
            </Link>
          )}
          {footer && <div className="flex shrink-0 items-center gap-2">{footer}</div>}
        </div>
        <nav aria-label={navLabel} className="scrollbar-hide flex gap-1 overflow-x-auto px-3 pb-3 sm:px-5">
          {sections.map((s) => {
            const active = isActive(pathname, s)
            return (
              <Link
                key={s.href}
                href={s.href}
                aria-current={active ? 'page' : undefined}
                className={cx(
                  'inline-flex shrink-0 items-center gap-2 rounded-full px-3.5 py-1.5 text-sm font-medium transition-colors pointer-coarse:py-2.5',
                  active ? 'bg-chrome-accent text-chrome-accent-fg' : 'text-chrome-fg/75 hover:bg-chrome-fg/10 hover:text-chrome-fg',
                )}
              >
                <Icon name={s.icon} className="h-4 w-4" />
                {s.label}
                {!active && <NavBadge badge={s.badge} />}
              </Link>
            )
          })}
        </nav>
      </header>

      {/* Printing (e.g. the prep sheet) shows the page only */}
      <div className="lg:pl-64 print:pl-0">
        {banner}
        <main className="mx-auto max-w-7xl px-4 py-8 sm:px-6 lg:px-10 lg:py-10 print:p-0">{children}</main>
      </div>
    </div>
  )
}
