'use client'

import { usePathname } from 'next/navigation'
import { useEffect, useState, type CSSProperties, type ReactNode } from 'react'
import { visiblePath } from '@/lib/routing'
import { BottomSheet } from './BottomSheet'
import { cx } from './cx'
import { Icon, type IconName } from './Icon'
import { NavigationScope, NavLink, PendingContent, useCurrentPath } from './navigation'
import { PageSkeleton } from './PageSkeleton'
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

/**
 * Phones get a bottom tab bar instead of the top bar's scrolling links: the sections in `tabs`,
 * plus a More tab whose sheet lists the other sections and `sheetFooter` (site link, language,
 * sign out...).
 */
export interface BottomNav {
  /** hrefs of the sections shown as tabs, in order; every other section goes in More */
  tabs: string[]
  moreLabel: string
  closeLabel: string
  /** Under the sections in the More sheet */
  sheetFooter?: ReactNode
  /** Right side of the slim top bar, e.g. a link to the site */
  topAction?: ReactNode
}

function isActive(pathname: string, s: ShellSection): boolean {
  const path = visiblePath(pathname)
  if (s.exact) return path === s.href
  return path === s.href || path.startsWith(`${s.href}/`)
}

type AppShellProps = {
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
  /** A bottom tab bar on phones (the dashboard); without it, the top bar lists every section */
  bottomNav?: BottomNav
  children: ReactNode
}

/**
 * The app frame shared by the owner dashboard and the operator pages: a fixed sidebar on large
 * screens; on small ones, a bottom tab bar when `bottomNav` is given (the dashboard), else a top
 * bar with scrollable section links (the operator console). Its colors are the `chrome`
 * tokens: the platform's forest and gold by default, the business's brand in the dashboard.
 *
 * It is the outermost NavigationScope: a tapped nav item shows as current at once and the page
 * area shows a skeleton until the page arrives.
 */
export function AppShell(props: AppShellProps) {
  return (
    <NavigationScope>
      <ShellFrame {...props} />
    </NavigationScope>
  )
}

function ShellFrame({
  homeHref,
  subtitle,
  sections,
  navLabel,
  identity,
  footer,
  credit,
  banner,
  style,
  bottomNav,
  children,
}: AppShellProps) {
  // The real path closes the More sheet; the optimistic one highlights the tapped item at once
  const pathname = usePathname()
  const current = useCurrentPath()

  return (
    <div style={style} className="min-h-screen flex-1 bg-surface">
      <aside className="fixed inset-y-0 left-0 z-40 hidden w-64 flex-col overflow-hidden bg-chrome text-chrome-fg lg:flex print:hidden">
        <div aria-hidden="true" className="pointer-events-none absolute -right-24 -top-24 h-64 w-64 rounded-full bg-chrome-accent/20 blur-3xl" />
        <div aria-hidden="true" className="pointer-events-none absolute -bottom-32 -left-20 h-64 w-64 rounded-full bg-chrome-accent/10 blur-3xl" />

        <div className="relative px-4 pb-5 pt-6">
          {identity ? (
            identity.sidebar
          ) : (
            <NavLink href={homeHref} className="ml-2 inline-block rounded focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-chrome-accent">
              <Wordmark tone="light" className="text-2xl" />
            </NavLink>
          )}
          <p className="ml-2 mt-2 text-xs font-semibold uppercase tracking-widest text-chrome-fg/65">{subtitle}</p>
        </div>

        <nav aria-label={navLabel} className="relative flex-1 overflow-y-auto px-3">
          <ul className="space-y-1">
            {sections.map((s) => {
              const active = isActive(current, s)
              return (
                <li key={s.href}>
                  <NavLink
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
                  </NavLink>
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

      {bottomNav ? (
        <MobileBottomNav
          pathname={pathname}
          current={current}
          sections={sections}
          navLabel={navLabel}
          identity={
            identity?.mobile ?? (
              <NavLink href={homeHref} className="flex min-w-0 items-baseline gap-2">
                <Wordmark tone="light" />
                <span className="truncate text-xs font-semibold uppercase tracking-widest text-chrome-fg/65">{subtitle}</span>
              </NavLink>
            )
          }
          nav={bottomNav}
        />
      ) : (
        <header className="sticky top-0 z-40 bg-chrome text-chrome-fg shadow-lg shadow-black/10 lg:hidden print:hidden">
          <div className="flex h-14 items-center justify-between gap-3 px-4 sm:px-6">
            {identity ? (
              <div className="min-w-0 flex-1">{identity.mobile}</div>
            ) : (
              <NavLink href={homeHref} className="flex min-w-0 items-baseline gap-2">
                <Wordmark tone="light" />
                <span className="truncate text-xs font-semibold uppercase tracking-widest text-chrome-fg/65">{subtitle}</span>
              </NavLink>
            )}
            {footer && <div className="flex shrink-0 items-center gap-2">{footer}</div>}
          </div>
          <nav aria-label={navLabel} className="scrollbar-hide flex gap-1 overflow-x-auto px-3 pb-3 sm:px-5">
            {sections.map((s) => {
              const active = isActive(current, s)
              return (
                <NavLink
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
                </NavLink>
              )
            })}
          </nav>
        </header>
      )}

      {/* Printing (e.g. the prep sheet) shows the page only */}
      <div className="lg:pl-64 print:pl-0">
        {banner}
        {/* --bottom-nav (globals.css) is the bottom bar's height on phones, 0 elsewhere */}
        <main className="mx-auto max-w-7xl px-gutter pb-[calc(2rem+var(--bottom-nav))] pt-8 lg:py-10 print:p-0">
          <PendingContent fallback={<PageSkeleton />}>{children}</PendingContent>
        </main>
      </div>
    </div>
  )
}

function TabBadge({ badge }: { badge?: ShellSection['badge'] }) {
  if (!badge?.count) return null
  return (
    <span className="absolute -right-1 -top-1.5 inline-flex h-[1.125rem] min-w-[1.125rem] items-center justify-center rounded-full bg-chrome-accent px-1 text-[0.6875rem] font-bold leading-none text-chrome-accent-fg ring-2 ring-chrome" aria-label={badge.label}>
      {badge.count > 99 ? '99+' : badge.count}
    </span>
  )
}

/**
 * Phones: a slim top bar (identity, one action) and a tab bar fixed to the bottom, clear of the
 * iPhone home indicator, with a More sheet for the remaining sections.
 */
function MobileBottomNav({ pathname, current, sections, navLabel, identity, nav }: {
  pathname: string
  /** The path to highlight: the page being opened while one is pending */
  current: string
  sections: ShellSection[]
  navLabel: string
  identity?: ReactNode
  nav: BottomNav
}) {
  const [moreOpen, setMoreOpen] = useState(false)
  const tabs = nav.tabs.flatMap((href) => sections.find((s) => s.href === href) ?? [])
  const more = sections.filter((s) => !nav.tabs.includes(s.href))
  const moreActive = more.some((s) => isActive(current, s))
  const moreBadge = more.some((s) => s.badge?.count)

  // Sheet links replace the sheet's history entry (see below); close it once the new page is in
  const [openedAt, setOpenedAt] = useState(pathname)
  if (openedAt !== pathname) {
    setOpenedAt(pathname)
    setMoreOpen(false)
  }
  // Rotating to a wide screen shows the sidebar: nothing should stay open over it
  useEffect(() => {
    const wide = window.matchMedia('(min-width: 64rem)')
    const close = () => wide.matches && setMoreOpen(false)
    wide.addEventListener('change', close)
    return () => wide.removeEventListener('change', close)
  }, [])

  const tabClasses = (active: boolean) =>
    cx(
      'flex h-16 min-w-0 flex-1 flex-col items-center justify-center gap-1 text-xs font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-chrome-accent',
      active ? 'text-chrome-fg' : 'text-chrome-fg/70 hover:text-chrome-fg',
    )
  const tabIcon = (icon: IconName, active: boolean, badge: ReactNode) => (
    <span className={cx('relative flex h-7 w-12 items-center justify-center rounded-full transition-colors', active && 'bg-chrome-accent text-chrome-accent-fg')}>
      <Icon name={icon} className="h-5 w-5" />
      {badge}
    </span>
  )

  return (
    <>
      <header className="sticky top-0 z-40 bg-chrome pt-[env(safe-area-inset-top)] text-chrome-fg shadow-lg shadow-black/10 lg:hidden print:hidden">
        <div className="flex h-14 items-center justify-between gap-3 pl-[max(1rem,env(safe-area-inset-left))] pr-[max(0.5rem,env(safe-area-inset-right))]">
          <div className="min-w-0 flex-1">{identity}</div>
          {nav.topAction && <div className="flex shrink-0 items-center">{nav.topAction}</div>}
        </div>
      </header>

      <nav
        aria-label={navLabel}
        data-bottom-nav=""
        className="fixed inset-x-0 bottom-0 z-40 border-t border-chrome-fg/10 bg-chrome pb-[env(safe-area-inset-bottom)] pl-[env(safe-area-inset-left)] pr-[env(safe-area-inset-right)] text-chrome-fg shadow-[0_-8px_24px_-12px_rgb(0_0_0/0.25)] lg:hidden print:hidden"
      >
        <ul className="flex">
          {tabs.map((s) => {
            const active = isActive(current, s)
            return (
              <li key={s.href} className="flex min-w-0 flex-1">
                <NavLink href={s.href} aria-current={active ? 'page' : undefined} className={tabClasses(active)}>
                  {tabIcon(s.icon, active, <TabBadge badge={s.badge} />)}
                  <span className="max-w-full truncate px-1">{s.label}</span>
                </NavLink>
              </li>
            )
          })}
          <li className="flex min-w-0 flex-1">
            <button type="button" aria-haspopup="dialog" aria-expanded={moreOpen} onClick={() => setMoreOpen(true)} className={tabClasses(moreActive)}>
              {tabIcon('more', moreActive, moreBadge && <span aria-hidden="true" className="absolute right-2 top-0 h-2.5 w-2.5 rounded-full bg-chrome-accent ring-2 ring-chrome" />)}
              <span className="max-w-full truncate px-1">{nav.moreLabel}</span>
              {more.map((s) => s.badge?.count ? <span key={s.href} className="sr-only">{s.badge.label}</span> : null)}
            </button>
          </li>
        </ul>
      </nav>

      <BottomSheet open={moreOpen} onClose={() => setMoreOpen(false)} title={nav.moreLabel} closeLabel={nav.closeLabel} className="text-foreground">
        {more.length > 0 && (
          <ul className="-mx-2 mb-2 space-y-0.5">
            {more.map((s) => {
              const active = isActive(current, s)
              return (
                <li key={s.href}>
                  {/* replace: the sheet's own history entry becomes the new page, so Back from it
                      returns to where the sheet was opened (see useCloseOnBack) */}
                  <NavLink
                    href={s.href}
                    replace
                    aria-current={active ? 'page' : undefined}
                    onClick={(e) => {
                      if (!active) return
                      e.preventDefault()
                      setMoreOpen(false)
                    }}
                    className={cx(
                      'flex min-h-12 items-center gap-3 rounded-xl px-3 text-base font-medium transition-colors',
                      active ? 'bg-neutral-soft text-primary' : 'text-foreground hover:bg-neutral-soft/60',
                    )}
                  >
                    <Icon name={s.icon} className={cx('h-5 w-5', active ? 'text-primary' : 'text-muted')} />
                    <span className="min-w-0 flex-1 truncate">{s.label}</span>
                    {s.badge?.count ? (
                      <span className="inline-flex min-w-6 items-center justify-center rounded-full bg-warning-soft px-1.5 text-sm font-bold text-warning" aria-label={s.badge.label}>
                        {s.badge.count > 99 ? '99+' : s.badge.count}
                      </span>
                    ) : null}
                  </NavLink>
                </li>
              )
            })}
          </ul>
        )}
        {nav.sheetFooter && <div className={cx(more.length > 0 && 'border-t border-border pt-3')}>{nav.sheetFooter}</div>}
      </BottomSheet>
    </>
  )
}
