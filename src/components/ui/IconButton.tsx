import type { ComponentProps } from 'react'
import { cx } from './cx'
import { Icon, type IconName } from './Icon'

const tones = {
  neutral: 'hover:bg-neutral-soft hover:text-primary',
  /** Remove and delete actions */
  danger: 'hover:bg-danger-soft hover:text-danger',
} as const

/**
 * A round, icon-only button for row actions (remove, move). `label` is required: it is the only
 * name a screen reader gets. Grows to a 40px touch target on coarse pointers.
 */
export function IconButton({
  icon,
  label,
  tone = 'neutral',
  className,
  type = 'button',
  ...props
}: { icon: IconName; label: string; tone?: keyof typeof tones } & Omit<ComponentProps<'button'>, 'children' | 'aria-label'>) {
  return (
    <button
      type={type}
      aria-label={label}
      className={cx(
        'inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-muted transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent disabled:pointer-events-none disabled:opacity-25 pointer-coarse:h-10 pointer-coarse:w-10',
        tones[tone],
        className,
      )}
      {...props}
    >
      <Icon name={icon} className="h-4 w-4" />
    </button>
  )
}
