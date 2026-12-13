'use client'

import Link from 'next/link'
import { usePathname } from 'next/navigation'
import type { ReactNode } from 'react'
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
}

function isActive(pathname: string, s: ShellSection): boolean {
  const path = visiblePath(pathname)
  if (s.exact) return path === s.href
  return path === s.href || path.startsWith(`${s.href}/`)
}

/**
 * The app frame shared by the owner dashboard and the operator pages: a fixed forest-green
 * sidebar on large screens, a top bar with scrollable section links on small ones.
 */
export function AppShell({
  homeHref,
  subtitle,
  sections,
  navLabel,
  top,
  footer,
  banner,
  children,
}: {
  homeHref: string
  subtitle: ReactNode
  sections: ShellSection[]
  navLabel: string
  /** Under the wordmark, e.g. a business switcher */
  top?: ReactNode
  /** Bottom of the sidebar / right of the mobile bar */
  footer?: ReactNode
  /** A strip above the page content, e.g. a support-mode or billing notice */
  banner?: ReactNode
  children: ReactNode
}) {
  const pathname = usePathname()

  return (
    <div className="min-h-screen flex-1 bg-surface">
      <aside className="fixed inset-y-0 left-0 z-40 hidden w-64 flex-col overflow-hidden bg-primary text-white lg:flex">
        <div aria-hidden="true" className="pointer-events-none absolute -right-24 -top-24 h-64 w-64 rounded-full bg-accent/20 blur-3xl" />
        <div aria-hidden="true" className="pointer-events-none absolute -bottom-32 -left-20 h-64 w-64 rounded-full bg-accent/10 blur-3xl" />

        <div className="relative px-6 pb-5 pt-7">
          <Link href={homeHref} className="inline-block rounded focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent">
            <Wordmark tone="light" className="text-2xl" />
          </Link>
          <p className="mt-1 text-xs font-semibold uppercase tracking-widest text-accent-light">{subtitle}</p>
          {top && <div className="mt-5">{top}</div>}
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
                      'relative flex items-center gap-3 rounded-xl px-3 py-2.5 text-sm font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent',
                      active ? 'bg-white/10 text-white' : 'text-white/70 hover:bg-white/5 hover:text-white',
                    )}
                  >
                    {active && <span aria-hidden="true" className="absolute left-0 top-1/2 h-5 w-1 -translate-y-1/2 rounded-r-full bg-accent" />}
                    <Icon name={s.icon} className={cx('h-5 w-5', active ? 'text-accent-light' : 'text-white/60')} />
                    {s.label}
                  </Link>
                </li>
              )
            })}
          </ul>
        </nav>

        {footer && <div className="relative border-t border-white/10 px-6 py-5">{footer}</div>}
      </aside>

      <header className="sticky top-0 z-40 bg-primary text-white shadow-lg shadow-primary/10 lg:hidden">
        <div className="flex h-14 items-center justify-between gap-3 px-4 sm:px-6">
          <Link href={homeHref} className="flex min-w-0 items-baseline gap-2">
            <Wordmark tone="light" />
            <span className="truncate text-xs font-semibold uppercase tracking-widest text-accent-light">{subtitle}</span>
          </Link>
          {footer && <div className="flex shrink-0 items-center gap-2">{footer}</div>}
        </div>
        {top && <div className="px-4 pb-2 sm:px-6">{top}</div>}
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
                  active ? 'bg-accent text-accent-foreground' : 'text-white/75 hover:bg-white/10 hover:text-white',
                )}
              >
                <Icon name={s.icon} className="h-4 w-4" />
                {s.label}
              </Link>
            )
          })}
        </nav>
      </header>

      <div className="lg:pl-64">
        {banner}
        <main className="mx-auto max-w-7xl px-4 py-8 sm:px-6 lg:px-10 lg:py-10">{children}</main>
      </div>
    </div>
  )
}
