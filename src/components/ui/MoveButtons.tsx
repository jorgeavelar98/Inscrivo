'use client'

import { cx } from './cx'
import { Icon } from './Icon'

const buttonClasses =
  'inline-flex h-8 w-8 items-center justify-center rounded-full text-muted transition-colors hover:bg-neutral-soft hover:text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent disabled:pointer-events-none disabled:opacity-25 pointer-coarse:h-10 pointer-coarse:w-10'

/**
 * Up/down buttons for reordering a list. Used instead of drag and drop: they work the same with
 * a thumb, a mouse, a keyboard and a screen reader.
 */
export function MoveButtons({
  onMove,
  canUp,
  canDown,
  upLabel,
  downLabel,
  disabled,
  className,
}: {
  onMove: (direction: -1 | 1) => void
  canUp: boolean
  canDown: boolean
  upLabel: string
  downLabel: string
  disabled?: boolean
  className?: string
}) {
  return (
    <span className={cx('inline-flex shrink-0', className)}>
      <button type="button" className={buttonClasses} aria-label={upLabel} disabled={disabled || !canUp} onClick={() => onMove(-1)}>
        <Icon name="arrowUp" className="h-4 w-4" />
      </button>
      <button type="button" className={buttonClasses} aria-label={downLabel} disabled={disabled || !canDown} onClick={() => onMove(1)}>
        <Icon name="arrowDown" className="h-4 w-4" />
      </button>
    </span>
  )
}
