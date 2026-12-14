'use client'

import { NavLink } from '@/components/ui/navigation'
import { useMessages } from '@/lib/i18n/provider'
import { usePopover, popoverPanelClasses } from '@/components/ui/Popover'
import { Icon } from '@/components/ui/Icon'
import { cx } from '@/components/ui/cx'
import { BusinessMark } from './BusinessMark'

export interface SwitcherBusiness {
  slug: string
  name: string
  logoUrl: string | null
  /** #rrggbb brand color for the monogram */
  color: string
}

/**
 * The current business's logo (or monogram) and name at the top of the dashboard chrome; opens a
 * menu of the user's other businesses. `compact` is the one-line version for the mobile bar.
 */
export function BusinessSwitcher({ current, businesses, compact = false }: { current: SwitcherBusiness; businesses: SwitcherBusiness[]; compact?: boolean }) {
  const m = useMessages()
  const pop = usePopover()
  return (
    <div {...pop.rootProps} className="relative min-w-0">
      <button
        type="button"
        {...pop.triggerProps}
        aria-label={`${m.nav.switchBusiness}: ${current.name}`}
        className={cx(
          'flex w-full min-w-0 items-center gap-2 rounded-xl text-left text-chrome-fg transition-colors hover:bg-chrome-fg/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-chrome-accent',
          compact ? '-ml-1.5 px-1.5 py-1' : 'p-2',
        )}
      >
        <BusinessMark
          name={current.name}
          logoUrl={current.logoUrl}
          color={current.color}
          size={compact ? 'sm' : 'md'}
          nameLines={compact ? 1 : 2}
          className="flex-1"
          nameClassName={cx('font-chrome', compact ? 'text-base' : 'text-lg')}
        />
        <Icon name="chevronDown" className={cx('h-4 w-4 shrink-0 text-chrome-fg/60 transition-transform', pop.open && 'rotate-180')} />
      </button>
      <div {...pop.panelProps} className={cx(popoverPanelClasses, 'w-72 text-foreground')}>
        {pop.open && (
          <ul className="overflow-y-auto p-1">
            {businesses.map((b) => (
              <li key={b.slug}>
                <NavLink
                  href={`/${b.slug}`}
                  onClick={() => pop.closeMenu(false)}
                  aria-current={b.slug === current.slug ? 'page' : undefined}
                  className={cx('flex items-center gap-2 rounded-lg px-2 py-1.5 text-sm hover:bg-neutral-soft', b.slug === current.slug && 'bg-neutral-soft/60')}
                >
                  <BusinessMark name={b.name} logoUrl={b.logoUrl} color={b.color} size="sm" nameLines={1} className="flex-1 gap-2" nameClassName="font-medium" />
                  {b.slug === current.slug && <Icon name="check" className="h-4 w-4 shrink-0 text-success" />}
                </NavLink>
              </li>
            ))}
            <li className="mt-1 border-t border-border pt-1">
              <NavLink href="/onboarding" className="flex items-center gap-2 rounded-lg px-3 py-2 text-sm text-muted hover:bg-neutral-soft hover:text-primary">
                <Icon name="plus" className="h-4 w-4" /> {m.nav.addBusiness}
              </NavLink>
            </li>
          </ul>
        )}
      </div>
    </div>
  )
}
