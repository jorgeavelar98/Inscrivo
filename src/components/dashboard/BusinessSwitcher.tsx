'use client'

import Link from 'next/link'
import { useMessages } from '@/lib/i18n/provider'
import { usePopover, popoverPanelClasses } from '@/components/ui/Popover'
import { Icon } from '@/components/ui/Icon'
import { cx } from '@/components/ui/cx'

export interface SwitcherBusiness {
  slug: string
  name: string
}

/** The current business's name; opens a menu of the user's other businesses. */
export function BusinessSwitcher({ current, businesses }: { current: SwitcherBusiness; businesses: SwitcherBusiness[] }) {
  const m = useMessages()
  const pop = usePopover()
  return (
    <div {...pop.rootProps} className="relative">
      <button
        type="button"
        {...pop.triggerProps}
        aria-label={`${m.nav.switchBusiness}: ${current.name}`}
        className="flex w-full items-center gap-2 rounded-xl bg-white/10 px-3 py-2 text-left text-sm font-semibold text-white transition-colors hover:bg-white/15"
      >
        <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-md bg-accent text-xs font-extrabold text-accent-foreground">
          {current.name.slice(0, 1).toUpperCase()}
        </span>
        <span className="min-w-0 flex-1 truncate">{current.name}</span>
        <Icon name="chevronDown" className={cx('h-4 w-4 text-white/60 transition-transform', pop.open && 'rotate-180')} />
      </button>
      <div {...pop.panelProps} className={cx(popoverPanelClasses, 'w-full min-w-56 text-foreground')}>
        {pop.open && (
          <ul className="p-1">
            {businesses.map((b) => (
              <li key={b.slug}>
                <Link
                  href={`/${b.slug}`}
                  onClick={() => pop.closeMenu(false)}
                  className={cx('flex items-center gap-2 rounded-lg px-3 py-2 text-sm hover:bg-neutral-soft', b.slug === current.slug && 'font-semibold text-primary')}
                >
                  <span className="min-w-0 flex-1 truncate">{b.name}</span>
                  {b.slug === current.slug && <Icon name="check" className="h-4 w-4 text-accent-dark" />}
                </Link>
              </li>
            ))}
            <li className="mt-1 border-t border-border pt-1">
              <Link href="/onboarding" className="flex items-center gap-2 rounded-lg px-3 py-2 text-sm text-muted hover:bg-neutral-soft hover:text-primary">
                <Icon name="plus" className="h-4 w-4" /> {m.nav.addBusiness}
              </Link>
            </li>
          </ul>
        )}
      </div>
    </div>
  )
}
