'use client'

import { useId } from 'react'
import { cx } from './cx'

/**
 * A small set of mutually exclusive choices shown side by side (a radio group underneath), for
 * choices with two to four short options: "One / Several", "Light / Dark".
 */
export function SegmentedControl<T extends string>({
  options,
  value,
  onChange,
  label,
  className,
}: {
  options: readonly { value: T; label: string }[]
  value: T
  onChange: (value: T) => void
  /** Accessible name of the group */
  label: string
  className?: string
}) {
  const name = useId()
  return (
    <div role="radiogroup" aria-label={label} className={cx('inline-flex rounded-full bg-neutral-soft p-1', className)}>
      {options.map((o) => (
        <label
          key={o.value}
          className={cx(
            'relative cursor-pointer rounded-full px-3.5 py-1.5 text-sm font-semibold transition-colors has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-accent pointer-coarse:py-2',
            o.value === value ? 'bg-background text-primary shadow-sm' : 'text-muted hover:text-primary',
          )}
        >
          <input type="radio" name={name} value={o.value} checked={o.value === value} onChange={() => onChange(o.value)} className="sr-only" />
          {o.label}
        </label>
      ))}
    </div>
  )
}
