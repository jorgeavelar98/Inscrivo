import { NavLink } from './navigation'
import type { ComponentProps } from 'react'
import { cx } from './cx'
import { Spinner } from './Spinner'

export type ButtonVariant = 'primary' | 'secondary' | 'subtle' | 'ghost' | 'dark' | 'danger'
export type ButtonSize = 'xs' | 'sm' | 'md' | 'lg'

const base =
  'inline-flex items-center justify-center gap-2 rounded-full font-semibold transition-all duration-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent focus-visible:ring-offset-2 disabled:pointer-events-none disabled:opacity-40'

const variants: Record<ButtonVariant, string> = {
  /** Gold call to action */
  primary: 'bg-accent text-accent-foreground shadow-lg shadow-accent/20 hover:bg-accent-dark hover:-translate-y-0.5',
  /** White with a border, for light backgrounds */
  secondary: 'bg-white text-primary border border-border hover:border-accent hover:text-accent',
  /** Quiet text button, for light backgrounds */
  subtle: 'text-muted hover:bg-neutral-soft hover:text-primary',
  /** Text link look, for the dark primary background */
  ghost: 'text-white/90 hover:text-white underline-offset-4 hover:underline',
  /** Forest green, for the main action inside the dashboard */
  dark: 'bg-primary text-white shadow-sm shadow-primary/20 hover:bg-primary-light',
  /** Destructive confirmations */
  danger: 'bg-danger text-white shadow-sm shadow-danger/20 hover:bg-danger/90',
}

const sizes: Record<ButtonSize, string> = {
  /** Compact, for buttons inside menus and dense toolbars */
  xs: 'px-3 py-1 text-xs min-h-[1.75rem] pointer-coarse:min-h-10',
  sm: 'px-3.5 py-1.5 text-sm min-h-[2.25rem] pointer-coarse:min-h-11',
  md: 'px-5 py-2 text-sm min-h-[2.5rem] pointer-coarse:min-h-11',
  lg: 'px-6 py-3 text-base min-h-[3rem]',
}

/** The site's button look, for any element: shared by Button, ButtonLink and CtaButton. */
export function buttonClasses({
  variant = 'primary',
  size = 'md',
}: { variant?: ButtonVariant; size?: ButtonSize } = {}): string {
  return cx(base, variants[variant], sizes[size])
}

type StyleProps = { variant?: ButtonVariant; size?: ButtonSize }

/**
 * `loading` shows a spinner on this button and disables it: give it to the button that started
 * the work (useActionRunner's `running`), and plain `disabled` to its siblings.
 */
export function Button({ variant, size, className, type = 'button', loading = false, disabled, children, ...props }: StyleProps & ComponentProps<'button'> & { loading?: boolean }) {
  return (
    <button type={type} className={cx(buttonClasses({ variant, size }), loading && 'disabled:opacity-70', className)} disabled={disabled || loading} aria-busy={loading || undefined} {...props}>
      {loading && <Spinner className="h-4 w-4" label="" />}
      {children}
    </button>
  )
}

export function ButtonLink({ variant, size, className, ...props }: StyleProps & ComponentProps<typeof NavLink>) {
  return <NavLink className={cx(buttonClasses({ variant, size }), className)} {...props} />
}
