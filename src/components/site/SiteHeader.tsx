'use client'

import { useState } from 'react'
import { actionLinkProps, type SiteAction, type SiteNavLink } from '@/lib/site/nav'
import { useMessages } from '@/lib/i18n/provider'
import { Icon } from '@/components/ui/Icon'
import { cx } from '@/components/ui/cx'
import { useCurrentPath } from '@/components/ui/navigation'
import { siteButtonClasses } from './primitives'
import { SiteLink, useSitePreview } from './SiteLink'

export function SiteHeader({ name, logoUrl, links, account = null, action }: { name: string; logoUrl: string | null; links: SiteNavLink[]; account?: SiteNavLink | null; action: SiteAction }) {
  const m = useMessages()
  // The tapped page shows as current at once, while it loads
  const current = useCurrentPath()
  const path = useSitePreview()?.path ?? current
  const [open, setOpen] = useState(false)
  const isActive = (href: string) => (href === '/' ? path === '/' : path.startsWith(href))

  return (
    <header className="sticky top-0 z-40 border-b border-site-border bg-site-bg/95 backdrop-blur">
      <div className="mx-auto flex h-16 max-w-6xl items-center justify-between gap-4 px-4 sm:px-6 lg:px-8">
        <SiteLink href="/" className="flex min-w-0 items-center gap-2">
          {logoUrl ? (
            // eslint-disable-next-line @next/next/no-img-element -- uploaded logos have unknown dimensions
            <img src={logoUrl} alt={name} className="h-10 w-auto max-w-[10rem] object-contain" />
          ) : (
            <span className="truncate font-brand text-xl font-bold text-brand">{name}</span>
          )}
        </SiteLink>
        <nav aria-label={m.site.menu} className="hidden items-center gap-6 md:flex">
          {links.map((l) => (
            <SiteLink key={l.href} href={l.href} aria-current={isActive(l.href) ? 'page' : undefined}
              className={cx('text-sm font-medium transition-colors hover:text-brand', isActive(l.href) ? 'text-brand' : 'text-site-text')}>
              {l.label}
            </SiteLink>
          ))}
          {account && (
            <SiteLink href={account.href} aria-current={isActive(account.href) ? 'page' : undefined}
              className={cx('text-sm font-medium transition-colors hover:text-brand', isActive(account.href) ? 'text-brand' : 'text-site-text')}>
              {account.label}
            </SiteLink>
          )}
          <a {...actionLinkProps(action)} className={siteButtonClasses('solid')}>{action.label}</a>
        </nav>
        <button type="button" className="-mr-2 p-2 md:hidden" aria-expanded={open} aria-label={m.site.menu} onClick={() => setOpen(!open)}>
          <Icon name={open ? 'x' : 'menu'} className="h-6 w-6" />
        </button>
      </div>
      {open && (
        <nav aria-label={m.site.menu} className="border-t border-site-border px-4 pb-4 md:hidden">
          {links.map((l) => (
            <SiteLink key={l.href} href={l.href} onClick={() => setOpen(false)} className={cx('block py-3 font-medium', isActive(l.href) && 'text-brand')}>
              {l.label}
            </SiteLink>
          ))}
          {account && (
            <SiteLink href={account.href} onClick={() => setOpen(false)} className={cx('block py-3 font-medium', isActive(account.href) && 'text-brand')}>
              {account.label}
            </SiteLink>
          )}
          <a {...actionLinkProps(action)} className={cx(siteButtonClasses('solid'), 'mt-2 w-full')}>{action.label}</a>
        </nav>
      )}
    </header>
  )
}
