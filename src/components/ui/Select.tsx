'use client'

import { cx } from './cx'
import { fieldClasses, type FieldSize } from './Field'
import { Icon } from './Icon'
import { OptionList, type Option } from './OptionList'
import { popoverPanelClasses, usePopover } from './Popover'

/**
 * A single-choice dropdown that matches the rest of the UI, replacing the browser's own <select>
 * (whose menu can't be styled). With `label` the button reads "Sort: Most reviews"; without it,
 * give `aria-label` so the button still has a name.
 */
export function Select<T extends string>({
  options,
  value,
  onChange,
  label,
  'aria-label': ariaLabel,
  size = 'md',
  className,
}: {
  options: readonly Option<T>[]
  value: T
  onChange: (value: T) => void
  label?: string
  'aria-label'?: string
  size?: FieldSize
  className?: string
}) {
  const pop = usePopover()
  const selected = options.find((o) => o.value === value)
  const name = label ?? ariaLabel ?? ''

  return (
    <div {...pop.rootProps} className={cx('relative inline-block', className)}>
      <button
        type="button"
        {...pop.triggerProps}
        aria-haspopup="listbox"
        aria-label={label ? undefined : `${name}: ${selected?.label ?? value}`}
        className={cx(fieldClasses({ size }), 'flex w-full cursor-pointer items-center gap-2 text-left', size === 'sm' ? 'pr-2' : 'pr-3')}
      >
        {label && <span className="text-muted">{label}</span>}
        <span className="truncate font-medium">{selected?.label ?? value}</span>
        <Icon name="chevronDown" className={cx('ml-auto h-4 w-4 text-muted transition-transform', pop.open && 'rotate-180')} />
      </button>

      <div {...pop.panelProps} className={popoverPanelClasses}>
        {pop.open && (
          <OptionList
            options={options}
            value={value}
            label={name}
            onSelect={(next) => {
              if (next !== value) onChange(next)
              pop.closeMenu(true)
            }}
          />
        )}
      </div>
    </div>
  )
}
