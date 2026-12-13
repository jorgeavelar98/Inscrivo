import type { ReactNode } from 'react'
import { cx } from './cx'
import { Icon, type IconName } from './Icon'
import { toneBadgeClasses, type Tone } from './tones'

const ICONS: Record<Tone, IconName> = {
  neutral: 'info', info: 'info', success: 'check', warning: 'alert', danger: 'alert', highlight: 'star',
}

/** An inline message box: form errors, warnings, setup hints. */
export function Alert({ tone = 'info', title, children, action, className }: {
  tone?: Tone
  title?: ReactNode
  children?: ReactNode
  action?: ReactNode
  className?: string
}) {
  return (
    <div role={tone === 'danger' ? 'alert' : 'status'} className={cx('flex gap-3 rounded-xl px-4 py-3 text-sm ring-1 ring-inset', toneBadgeClasses[tone], className)}>
      <Icon name={ICONS[tone]} className="mt-0.5 h-4 w-4" />
      <div className="min-w-0 flex-1">
        {title && <p className="font-semibold">{title}</p>}
        {children && <div className={cx(title ? 'mt-0.5' : null, 'opacity-90')}>{children}</div>}
      </div>
      {action && <div className="shrink-0 self-center">{action}</div>}
    </div>
  )
}
