import { NavLink } from './navigation'
import type { ReactNode } from 'react'
import { cardClasses } from '@/components/ui/Card'
import { cx } from '@/components/ui/cx'
import { Icon, type IconName } from '@/components/ui/Icon'
import { toneChipClasses, type Tone } from '@/components/ui/tones'

/** The row of stat cards under a page header: two across on phones, four on desktop. */
export function StatGrid({ children }: { children: ReactNode }) {
  return <div className="mb-8 grid grid-cols-2 gap-3 sm:gap-4 lg:grid-cols-4">{children}</div>
}

/**
 * One headline number. Give it `href` or `onClick` to make it a shortcut (e.g. to a filter), and
 * `active` to show that shortcut is on.
 */
export function StatCard({
  label,
  value,
  hint,
  icon,
  tone = 'neutral',
  href,
  onClick,
  active = false,
}: {
  label: string
  value: ReactNode
  hint?: ReactNode
  icon: IconName
  tone?: Tone
  href?: string
  onClick?: () => void
  active?: boolean
}) {
  const interactive = Boolean(href || onClick)
  const className = cx(
    cardClasses,
    'flex h-full w-full flex-col justify-start p-4 text-left transition-all sm:p-5',
    interactive &&
      'cursor-pointer hover:-translate-y-0.5 hover:border-accent/50 hover:shadow-lg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent',
    active && 'border-accent ring-2 ring-accent/40',
  )

  const body = (
    <>
      <div className="flex items-start justify-between gap-3">
        <p className="text-sm font-medium text-muted">{label}</p>
        <span className={cx('inline-flex h-9 w-9 items-center justify-center rounded-xl', toneChipClasses[tone])}>
          <Icon name={icon} className="h-[1.125rem] w-[1.125rem]" />
        </span>
      </div>
      <p className="mt-2 text-2xl font-extrabold tracking-tight text-primary tabular-nums sm:text-3xl">{value}</p>
      {hint && <p className="mt-1 text-xs text-muted">{hint}</p>}
    </>
  )

  if (href) {
    return (
      <NavLink href={href} className={className} aria-current={active ? 'true' : undefined}>
        {body}
      </NavLink>
    )
  }
  if (onClick) {
    return (
      <button type="button" onClick={onClick} className={className} aria-pressed={active}>
        {body}
      </button>
    )
  }
  return <div className={className}>{body}</div>
}
