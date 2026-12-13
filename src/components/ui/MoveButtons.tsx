'use client'

import { cx } from './cx'
import { IconButton } from './IconButton'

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
      <IconButton icon="arrowUp" label={upLabel} disabled={disabled || !canUp} onClick={() => onMove(-1)} />
      <IconButton icon="arrowDown" label={downLabel} disabled={disabled || !canDown} onClick={() => onMove(1)} />
    </span>
  )
}
