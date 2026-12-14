import { useId, type ComponentProps, type ReactNode } from 'react'
import { cx } from './cx'
import { fieldClasses } from './Field'

/**
 * A labeled form row: label, control, hint and error. Pass a render function to get the generated
 * id and aria props wired to the control:
 *
 *   <FormField label="Name" error={errors.name}>{(p) => <Input {...p} value=... />}</FormField>
 */
export function FormField({
  label,
  hint,
  error,
  required,
  className,
  children,
}: {
  label: ReactNode
  hint?: ReactNode
  error?: string | string[] | null
  required?: boolean
  className?: string
  children: (props: { id: string; 'aria-invalid'?: boolean; 'aria-describedby'?: string }) => ReactNode
}) {
  const id = useId()
  const message = Array.isArray(error) ? error[0] : error
  const describedBy = [hint && `${id}-hint`, message && `${id}-error`].filter(Boolean).join(' ') || undefined
  return (
    <div className={cx('flex flex-col gap-1.5', className)}>
      <label htmlFor={id} className="text-sm font-semibold text-foreground">
        {label}
        {required && <span className="ml-0.5 text-danger" aria-hidden="true">*</span>}
      </label>
      {children({ id, 'aria-invalid': message ? true : undefined, 'aria-describedby': describedBy })}
      {hint && !message && <p id={`${id}-hint`} className="text-xs text-muted">{hint}</p>}
      {message && <p id={`${id}-error`} className="text-xs font-medium text-danger">{message}</p>}
    </div>
  )
}

export function Textarea({ className, invalid, ...props }: ComponentProps<'textarea'> & { invalid?: boolean }) {
  return (
    <textarea
      className={cx(fieldClasses({ invalid }), 'h-auto min-h-24 py-2 leading-relaxed', className)}
      {...props}
    />
  )
}

export function Checkbox({
  label,
  description,
  className,
  ...props
}: Omit<ComponentProps<'input'>, 'type'> & { label: ReactNode; description?: ReactNode }) {
  return (
    <label className={cx('flex cursor-pointer items-start gap-3 rounded-lg', props.disabled && 'cursor-not-allowed opacity-60', className)}>
      <input
        type="checkbox"
        className="mt-0.5 h-4 w-4 shrink-0 cursor-pointer rounded border-border accent-primary pointer-coarse:h-5 pointer-coarse:w-5"
        {...props}
      />
      <span className="text-sm">
        <span className="font-medium text-foreground">{label}</span>
        {description && <span className="mt-0.5 block text-muted">{description}</span>}
      </span>
    </label>
  )
}

/** An on/off switch (a checkbox underneath, so it works in forms and with screen readers). */
export function Switch({
  checked,
  onCheckedChange,
  label,
  description,
  disabled,
}: {
  checked: boolean
  onCheckedChange: (checked: boolean) => void
  label: ReactNode
  description?: ReactNode
  disabled?: boolean
}) {
  return (
    <label className={cx('flex cursor-pointer items-center justify-between gap-4', disabled && 'cursor-not-allowed opacity-60')}>
      <span className="text-sm">
        <span className="font-semibold text-foreground">{label}</span>
        {description && <span className="mt-0.5 block text-muted">{description}</span>}
      </span>
      <span className="relative inline-flex shrink-0">
        <input
          type="checkbox"
          role="switch"
          className="peer sr-only"
          checked={checked}
          disabled={disabled}
          onChange={(e) => onCheckedChange(e.target.checked)}
        />
        <span className="h-6 w-11 rounded-full bg-neutral-soft ring-1 ring-inset ring-border transition-colors peer-checked:bg-primary peer-focus-visible:ring-2 peer-focus-visible:ring-accent" />
        <span className="pointer-events-none absolute left-0.5 top-0.5 h-5 w-5 rounded-full bg-white shadow transition-transform peer-checked:translate-x-5" />
      </span>
    </label>
  )
}

/** A titled group of fields inside a card-like form. */
export function FormSection({
  title,
  description,
  children,
  className,
}: {
  title: ReactNode
  description?: ReactNode
  children: ReactNode
  className?: string
}) {
  return (
    // grid-cols-1 (minmax(0, 1fr)) and min-w-0: content that can't wrap (a long title in a
    // truncated row) is clipped or wrapped inside the column instead of widening the page on phones
    <section className={cx('grid grid-cols-1 gap-6 border-b border-border py-8 first:pt-0 last:border-0 md:grid-cols-3', className)}>
      <div className="min-w-0">
        <h2 className="font-bold text-primary">{title}</h2>
        {description && <p className="mt-1 text-sm text-muted">{description}</p>}
      </div>
      <div className="flex min-w-0 flex-col gap-5 md:col-span-2">{children}</div>
    </section>
  )
}
