'use client'

import { useEffect, useRef, type KeyboardEvent, type ReactNode } from 'react'
import { cx } from './cx'
import { Icon } from './Icon'

export interface Option<T extends string = string> {
  value: T
  label: string
}

/**
 * The list inside a single-choice dropdown. Focus moves to the selected option when it appears,
 * the arrow keys, Home and End move between options, and Enter or Space picks one.
 */
export function OptionList<T extends string>({
  options,
  value,
  onSelect,
  label,
  renderOption,
}: {
  options: readonly Option<T>[]
  value: T
  onSelect: (value: T) => void
  /** Accessible name of the list */
  label: string
  /** What to show for an option; the label by default */
  renderOption?: (option: Option<T>) => ReactNode
}) {
  const listRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    const list = listRef.current
    const target =
      list?.querySelector<HTMLElement>('[aria-selected="true"]') ?? list?.querySelector<HTMLElement>('[role="option"]')
    target?.focus()
  }, [])

  function handleKeyDown(e: KeyboardEvent) {
    const items = Array.from(listRef.current?.querySelectorAll<HTMLElement>('[role="option"]') ?? [])
    const current = items.indexOf(document.activeElement as HTMLElement)
    const next =
      e.key === 'ArrowDown' ? Math.min(current + 1, items.length - 1)
      : e.key === 'ArrowUp' ? Math.max(current - 1, 0)
      : e.key === 'Home' ? 0
      : e.key === 'End' ? items.length - 1
      : -1
    if (next >= 0) {
      e.preventDefault()
      items[next]?.focus()
    }
  }

  return (
    <div
      ref={listRef}
      role="listbox"
      aria-label={label}
      onKeyDown={handleKeyDown}
      className="min-h-0 flex-1 overflow-y-auto overscroll-contain p-1.5"
    >
      {options.map((option) => {
        const selected = option.value === value
        return (
          <button
            key={option.value}
            type="button"
            role="option"
            aria-selected={selected}
            onClick={() => onSelect(option.value)}
            className={cx(
              'flex w-full items-center gap-2.5 rounded-lg px-2.5 py-2 pointer-coarse:py-3 text-left text-sm whitespace-nowrap transition-colors focus-visible:bg-surface focus-visible:outline-none',
              selected ? 'bg-primary/5 font-medium text-primary' : 'text-foreground hover:bg-surface',
            )}
          >
            <span className="flex-1">{renderOption ? renderOption(option) : option.label}</span>
            {selected && <Icon name="check" className="h-4 w-4 text-primary" />}
          </button>
        )
      })}
    </div>
  )
}
