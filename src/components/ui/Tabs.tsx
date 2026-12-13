'use client'

import Link from 'next/link'
import { cx } from './cx'

export interface TabItem<T extends string> {
  value: T
  label: string
  count?: number
}

const tabClasses = (active: boolean) =>
  cx(
    'inline-flex shrink-0 items-center gap-1.5 rounded-full px-3.5 py-1.5 text-sm font-semibold transition-colors pointer-coarse:py-2',
    active ? 'bg-primary text-white' : 'text-muted hover:bg-neutral-soft hover:text-primary',
  )

/** Segmented pill tabs, either as buttons (onChange) or links (hrefFor). */
export function Tabs<T extends string>({
  items,
  value,
  onChange,
  hrefFor,
  label,
  className,
}: {
  items: TabItem<T>[]
  value: T
  onChange?: (value: T) => void
  hrefFor?: (value: T) => string
  label: string
  className?: string
}) {
  return (
    <nav aria-label={label} className={cx('-mx-1 flex gap-1 overflow-x-auto px-1 pb-1', className)}>
      {items.map((item) => {
        const active = item.value === value
        const content = (
          <>
            {item.label}
            {item.count !== undefined && (
              <span className={cx('rounded-full px-1.5 text-xs', active ? 'bg-white/20' : 'bg-neutral-soft')}>{item.count}</span>
            )}
          </>
        )
        return hrefFor ? (
          <Link key={item.value} href={hrefFor(item.value)} aria-current={active ? 'page' : undefined} className={tabClasses(active)}>
            {content}
          </Link>
        ) : (
          <button key={item.value} type="button" aria-pressed={active} onClick={() => onChange?.(item.value)} className={tabClasses(active)}>
            {content}
          </button>
        )
      })}
    </nav>
  )
}
