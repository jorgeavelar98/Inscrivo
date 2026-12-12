'use client'

import Link from 'next/link'
import { usePathname } from 'next/navigation'
import { cx } from '@/components/ui/cx'
import { Icon, type IconName } from '@/components/ui/Icon'
import { Wordmark } from '@/components/ui/Wordmark'

/** Operator sections. Add a page under /operator and an entry here, and it gets a nav link. */
const OPERATOR_SECTIONS: { href: string; label: string; icon: IconName }[] = [
  { href: '/operator', label: 'Clients', icon: 'users' },
  { href: '/operator/leads', label: 'Leads', icon: 'target' },
]

/** /operator is the prefix of every section, so it only matches itself. */
function isActive(pathname: string, href: string): boolean {
  if (href === '/operator') return pathname === href
  return pathname === href || pathname.startsWith(`${href}/`)
}

/**
 * The operator navigation: a fixed forest-green sidebar on large screens, a top bar with
 * scrollable section links on small ones.
 */
export default function Sidebar() {
  const pathname = usePathname()

  return (
    <>
      {/* Desktop */}
      <aside className="fixed inset-y-0 left-0 z-40 hidden w-64 flex-col overflow-hidden bg-primary text-white lg:flex">
        <div
          aria-hidden="true"
          className="pointer-events-none absolute -right-24 -top-24 h-64 w-64 rounded-full bg-accent/20 blur-3xl"
        />
        <div
          aria-hidden="true"
          className="pointer-events-none absolute -bottom-32 -left-20 h-64 w-64 rounded-full bg-accent/10 blur-3xl"
        />

        <div className="relative px-6 pb-6 pt-7">
          <Link href="/operator" className="inline-block rounded focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent">
            <Wordmark tone="light" className="text-2xl" />
          </Link>
          <p className="mt-1 text-xs font-semibold uppercase tracking-widest text-accent-light">Operator</p>
        </div>

        <nav aria-label="Operator sections" className="relative flex-1 px-3">
          <ul className="space-y-1">
            {OPERATOR_SECTIONS.map(({ href, label, icon }) => {
              const active = isActive(pathname, href)
              return (
                <li key={href}>
                  <Link
                    href={href}
                    aria-current={active ? 'page' : undefined}
                    className={cx(
                      'relative flex items-center gap-3 rounded-xl px-3 py-2.5 text-sm font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent',
                      active ? 'bg-white/10 text-white' : 'text-white/70 hover:bg-white/5 hover:text-white',
                    )}
                  >
                    {active && (
                      <span aria-hidden="true" className="absolute left-0 top-1/2 h-5 w-1 -translate-y-1/2 rounded-r-full bg-accent" />
                    )}
                    <Icon name={icon} className={cx('h-5 w-5', active ? 'text-accent-light' : 'text-white/60')} />
                    {label}
                  </Link>
                </li>
              )
            })}
          </ul>
        </nav>

        <div className="relative border-t border-white/10 px-6 py-5">
          <Link
            href="/"
            target="_blank"
            className="inline-flex items-center gap-2 text-sm text-white/60 transition-colors hover:text-white"
          >
            View public site
            <Icon name="external" className="h-3.5 w-3.5" />
          </Link>
        </div>
      </aside>

      {/* Mobile */}
      <header className="sticky top-0 z-40 bg-primary text-white shadow-lg shadow-primary/10 lg:hidden">
        <div className="flex h-14 items-center justify-between px-4 sm:px-6">
          <Link href="/operator" className="flex items-baseline gap-2">
            <Wordmark tone="light" />
            <span className="text-xs font-semibold uppercase tracking-widest text-accent-light">Operator</span>
          </Link>
          <Link href="/" target="_blank" aria-label="View public site" className="-m-3 p-3 text-white/60 hover:text-white">
            <Icon name="external" className="h-4 w-4" />
          </Link>
        </div>
        <nav aria-label="Operator sections" className="flex gap-1 overflow-x-auto px-3 pb-3 sm:px-5">
          {OPERATOR_SECTIONS.map(({ href, label, icon }) => {
            const active = isActive(pathname, href)
            return (
              <Link
                key={href}
                href={href}
                aria-current={active ? 'page' : undefined}
                className={cx(
                  'inline-flex shrink-0 items-center gap-2 rounded-full px-3.5 py-1.5 pointer-coarse:py-2.5 text-sm font-medium transition-colors',
                  active ? 'bg-accent text-accent-foreground' : 'text-white/75 hover:bg-white/10 hover:text-white',
                )}
              >
                <Icon name={icon} className="h-4 w-4" />
                {label}
              </Link>
            )
          })}
        </nav>
      </header>
    </>
  )
}
