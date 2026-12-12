'use client'

import { useState } from 'react'
import { Button } from './Button'
import { cx } from './cx'
import { fieldClasses } from './Field'
import { Icon } from './Icon'
import { popoverPanelClasses, usePopover } from './Popover'

export interface MultiSelectOption<T extends string = string> {
  value: T
  label: string
  /** Shown at the right of the option, e.g. how many rows it would show */
  count?: number
}

const sameValues = (a: readonly string[], b: readonly string[]) => a.length === b.length && a.every((v) => b.includes(v))

/**
 * A dropdown for picking any number of options from a list: "Status: New, Contacted".
 * Nothing selected means "no filter" and reads as `allLabel`.
 *
 * Ticks are held in a draft while the menu is open and handed to `onChange` once, when it closes
 * (outside click, Escape, Tab away, or Done). That way a filter that triggers a request or a
 * navigation fires once per choice, not once per tick. `value` is the committed selection and
 * `onChange` receives the new one in the order of `options`.
 */
export function MultiSelect<T extends string>({
  label,
  options,
  value,
  onChange,
  allLabel = 'All',
  className,
}: {
  /** What is being chosen, shown in the button ("Status") and used as its accessible name */
  label: string
  options: readonly MultiSelectOption<T>[]
  value: readonly T[]
  onChange: (value: T[]) => void
  /** The button text when nothing is selected */
  allLabel?: string
  className?: string
}) {
  // A selected value that isn't in `options` (a bookmarked link to a category with no rows left)
  // still shows, and can be unticked, instead of silently reading as "All"
  const allOptions: readonly MultiSelectOption<T>[] = [
    ...options,
    ...value.filter((v) => !options.some((o) => o.value === v)).map((v) => ({ value: v, label: v })),
  ]
  const [draft, setDraft] = useState<readonly T[]>(value)
  const pop = usePopover({
    onOpen: () => setDraft(value),
    onClose: (discard) => {
      if (!discard && !sameValues(draft, value)) onChange(allOptions.filter((o) => draft.includes(o.value)).map((o) => o.value))
    },
  })

  function toggle(v: T) {
    setDraft((d) => (d.includes(v) ? d.filter((x) => x !== v) : [...d, v]))
  }

  const shown = pop.open ? draft : value
  const selected = allOptions.filter((o) => shown.includes(o.value))

  return (
    <div {...pop.rootProps} className={cx('relative inline-block', className)}>
      <button
        type="button"
        {...pop.triggerProps}
        className={cx(fieldClasses(), 'flex w-full cursor-pointer items-center gap-2 pr-3 text-left', selected.length > 0 && 'border-primary/30')}
      >
        <span className="text-muted">{label}</span>
        <span className={cx('max-w-[14rem] truncate font-medium', selected.length === 0 && 'text-foreground/70')}>
          {selected.length === 0 ? allLabel : selected.map((o) => o.label).join(', ')}
        </span>
        {selected.length > 1 && (
          <span className="rounded-full bg-primary px-1.5 text-xs font-semibold tabular-nums text-white">{selected.length}</span>
        )}
        <Icon name="chevronDown" className={cx('ml-auto h-4 w-4 text-muted transition-transform', pop.open && 'rotate-180')} />
      </button>

      <div {...pop.panelProps} role="group" aria-label={label} className={popoverPanelClasses}>
        {pop.open && (
          <>
            <ul className="min-h-0 flex-1 overflow-y-auto overscroll-contain p-1.5">
              {allOptions.map((option) => {
                const checked = draft.includes(option.value)
                return (
                  <li key={option.value}>
                    <label
                      className={cx(
                        'flex cursor-pointer items-center gap-2.5 rounded-lg px-2.5 py-2 pointer-coarse:py-3 text-sm whitespace-nowrap transition-colors focus-within:ring-2 focus-within:ring-accent/40',
                        checked ? 'bg-primary/5 font-medium text-primary' : 'text-foreground hover:bg-surface',
                      )}
                    >
                      <input
                        type="checkbox"
                        checked={checked}
                        onChange={() => toggle(option.value)}
                        className="h-4 w-4 cursor-pointer accent-primary pointer-coarse:h-5 pointer-coarse:w-5"
                      />
                      <span className="flex-1">{option.label}</span>
                      {option.count !== undefined && (
                        <span className="text-xs tabular-nums text-muted">{option.count.toLocaleString('en-US')}</span>
                      )}
                    </label>
                  </li>
                )
              })}
            </ul>
            <div className="flex items-center justify-between gap-2 border-t border-border bg-surface px-2.5 py-1.5">
              <Button variant="subtle" size="xs" disabled={draft.length === 0} onClick={() => setDraft([])}>
                Clear
              </Button>
              <Button variant="secondary" size="xs" onClick={() => pop.closeMenu(true)}>
                Apply
              </Button>
            </div>
          </>
        )}
      </div>
    </div>
  )
}
