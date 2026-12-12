import type { ComponentProps, ReactNode } from 'react'
import { cx } from './cx'
import { Icon, type IconName } from './Icon'

export type FieldSize = 'sm' | 'md'

const fieldSizes: Record<FieldSize, string> = {
  // 16px unless a mouse is the pointer: iOS Safari zooms the page when a field under 16px gets
  // focus, and a phone held sideways is wider than any width breakpoint, so this can't go by width
  sm: 'h-8 px-2.5 text-base pointer-fine:text-sm pointer-coarse:h-10',
  md: 'h-10 px-3 text-base pointer-fine:text-sm pointer-coarse:h-11',
}

/**
 * The look of every text field, select and textarea: white, rounded, gold focus ring.
 * `invalid` swaps in the danger tone (e.g. an overdue date).
 */
export function fieldClasses({ size = 'md', invalid = false }: { size?: FieldSize; invalid?: boolean } = {}): string {
  return cx(
    'rounded-lg border shadow-sm shadow-primary/5 transition-colors placeholder:text-muted/60 focus:outline-none focus:border-accent focus:ring-2 focus:ring-accent/30',
    invalid
      ? 'border-danger/40 bg-danger-soft text-danger'
      : 'border-border bg-background text-foreground hover:border-muted/40',
    fieldSizes[size],
  )
}

type FieldProps = { size?: FieldSize; invalid?: boolean }

export function Input({ size, invalid, className, ...props }: FieldProps & Omit<ComponentProps<'input'>, 'size'>) {
  return <input className={cx(fieldClasses({ size, invalid }), className)} {...props} />
}

/** A search box with a magnifier icon. */
export function SearchInput({ className, ...props }: Omit<ComponentProps<'input'>, 'size' | 'type'>) {
  return (
    <span className={cx('relative inline-flex', className)}>
      <Icon name="search" className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted" />
      <input type="search" className={cx(fieldClasses(), 'w-full pl-9')} {...props} />
    </span>
  )
}

/**
 * An on/off filter as a plain button, the height of the fields beside it: dark and filled while
 * on, outlined while off. For toggle filters like "Follow-ups due".
 */
export function ToggleButton({
  pressed,
  onPressedChange,
  icon,
  size = 'md',
  children,
}: {
  pressed: boolean
  onPressedChange: (pressed: boolean) => void
  icon?: IconName
  /** `md` matches the fields beside it; `sm` is a compact chip for secondary filters */
  size?: 'sm' | 'md'
  children: ReactNode
}) {
  return (
    <button
      type="button"
      aria-pressed={pressed}
      onClick={() => onPressedChange(!pressed)}
      className={cx(
        'inline-flex cursor-pointer items-center rounded-full border font-medium shadow-sm shadow-primary/5 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/40',
        size === 'sm' ? 'h-8 gap-1.5 pl-2.5 pr-3.5 text-xs pointer-coarse:h-10' : 'h-10 gap-2 pl-3 pr-4 text-sm pointer-coarse:h-11',
        pressed
          ? 'border-primary bg-primary text-white hover:bg-primary-light'
          : 'border-border bg-background text-foreground hover:border-muted/40',
      )}
    >
      {icon && <Icon name={icon} className={cx(size === 'sm' ? 'h-3.5 w-3.5' : 'h-4 w-4', pressed ? 'text-accent-light' : 'text-muted')} />}
      {children}
    </button>
  )
}
