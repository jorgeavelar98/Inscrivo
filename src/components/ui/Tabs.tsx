'use client'

import { cx } from './cx'
import { NavLink } from './navigation'

export interface TabItem<T extends string> {
  value: T
  label: string
  count?: number
  /** `warning` when the count needs attention (e.g. orders waiting for an answer) */
  countTone?: 'warning'
}

export type TabsVariant = 'pills' | 'chips'

const looks: Record<TabsVariant, { list: string; tab: string; active: string; idle: string }> = {
  /** Section tabs: one scrolling row */
  pills: {
    list: '-mx-1 flex gap-1 overflow-x-auto px-1 pb-1',
    tab: 'rounded-full px-3.5 py-1.5 pointer-coarse:py-2',
    active: 'bg-primary text-white',
    idle: 'text-muted hover:bg-neutral-soft hover:text-primary',
  },
  /** Filters over a list: outlined chips that wrap */
  chips: {
    list: 'flex flex-wrap gap-1.5',
    tab: 'rounded-full px-3.5 py-1.5 pointer-coarse:py-2',
    active: 'bg-primary text-white',
    idle: 'bg-white text-muted ring-1 ring-border hover:text-primary',
  },
}

/**
 * Tabs or filter chips, either as buttons (onChange) or links (hrefFor). Links open through the
 * nearest NavigationScope; give a `value` that already reflects a pending tap (useCurrentPath,
 * useSearchState) so the tapped tab shows as current at once.
 */
export function Tabs<T extends string>({
  items,
  value,
  onChange,
  hrefFor,
  label,
  variant = 'pills',
  className,
}: {
  items: TabItem<T>[]
  value: T
  onChange?: (value: T) => void
  hrefFor?: (value: T) => string
  label: string
  variant?: TabsVariant
  className?: string
}) {
  const look = looks[variant]
  return (
    <nav aria-label={label} className={cx(look.list, className)}>
      {items.map((item) => {
        const active = item.value === value
        const classes = cx('inline-flex shrink-0 items-center gap-1.5 text-sm font-semibold transition-colors', look.tab, active ? look.active : look.idle)
        const content = (
          <>
            {item.label}
            {item.count !== undefined && (
              <span className={cx('rounded-full px-1.5 text-xs', active ? 'bg-white/20' : item.countTone === 'warning' ? 'bg-warning-soft text-warning' : 'bg-neutral-soft')}>
                {item.count}
              </span>
            )}
          </>
        )
        return hrefFor ? (
          <NavLink key={item.value} href={hrefFor(item.value)} aria-current={active ? 'page' : undefined} className={classes}>
            {content}
          </NavLink>
        ) : (
          <button key={item.value} type="button" aria-pressed={active} onClick={() => onChange?.(item.value)} className={classes}>
            {content}
          </button>
        )
      })}
    </nav>
  )
}
