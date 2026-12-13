import type { ReactNode } from 'react'
import { cx } from './cx'
import { Icon, type IconName } from './Icon'
import { toneChipClasses, type Tone } from './tones'

/** What a list or page shows when there is nothing in it yet, with an optional next step. */
export function EmptyState({
  icon = 'inbox',
  tone = 'neutral',
  title,
  description,
  action,
  className,
}: {
  icon?: IconName
  tone?: Tone
  title: ReactNode
  description?: ReactNode
  action?: ReactNode
  className?: string
}) {
  return (
    <div className={cx('flex flex-col items-center px-6 py-14 text-center', className)}>
      <span className={cx('mb-4 inline-flex h-12 w-12 items-center justify-center rounded-2xl', toneChipClasses[tone])}>
        <Icon name={icon} className="h-6 w-6" />
      </span>
      <h3 className="text-lg font-bold text-primary">{title}</h3>
      {description && <p className="mt-1 max-w-md text-pretty text-sm text-muted">{description}</p>}
      {action && <div className="mt-5">{action}</div>}
    </div>
  )
}
