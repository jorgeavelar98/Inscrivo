'use client'

import { useEffect, useRef, type KeyboardEvent } from 'react'
import { cx } from './cx'
import { buttonClasses } from './Button'
import { Icon, type IconName } from './Icon'
import { popoverPanelClasses, usePopover } from './Popover'

export interface ActionMenuItem {
  label: string
  icon?: IconName
  onSelect: () => void
  /** Destructive actions show in the danger color */
  danger?: boolean
  disabled?: boolean
}

/**
 * A "⋯" button that opens a short list of actions for one row (edit, duplicate, archive…). Built
 * on usePopover, so it closes on Escape, outside taps and tabbing away; the arrow keys move between
 * actions. `label` names the button for screen readers ("Actions for Gel manicure").
 */
export function ActionMenu({
  label,
  items,
  button,
  className,
}: {
  label: string
  items: ActionMenuItem[]
  /** Show a labelled secondary button ("Add from template") instead of the "⋯" icon */
  button?: { text: string; icon?: IconName }
  className?: string
}) {
  const pop = usePopover()

  return (
    <div {...pop.rootProps} className={cx('relative inline-block', className)}>
      {button ? (
        <button type="button" {...pop.triggerProps} aria-haspopup="menu" className={buttonClasses({ variant: 'secondary', size: 'sm' })}>
          {button.icon && <Icon name={button.icon} className="h-4 w-4" />}
          {button.text}
          <Icon name="chevronDown" className={cx('h-4 w-4 transition-transform', pop.open && 'rotate-180')} />
        </button>
      ) : (
        <button
          type="button"
          {...pop.triggerProps}
          aria-haspopup="menu"
          aria-label={label}
          className="inline-flex h-9 w-9 items-center justify-center rounded-full text-muted transition-colors hover:bg-neutral-soft hover:text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent pointer-coarse:h-11 pointer-coarse:w-11"
        >
          <Icon name="more" className="h-5 w-5" />
        </button>
      )}
      <div {...pop.panelProps} className={cx(popoverPanelClasses, 'min-w-44')}>
        {pop.open && (
          <MenuList
            label={label}
            items={items}
            onDone={(item) => {
              pop.closeMenu(true)
              item.onSelect()
            }}
          />
        )}
      </div>
    </div>
  )
}

function MenuList({ label, items, onDone }: { label: string; items: ActionMenuItem[]; onDone: (item: ActionMenuItem) => void }) {
  const ref = useRef<HTMLDivElement>(null)
  useEffect(() => {
    ref.current?.querySelector<HTMLElement>('[role="menuitem"]:not([disabled])')?.focus()
  }, [])

  function onKeyDown(e: KeyboardEvent) {
    const buttons = Array.from(ref.current?.querySelectorAll<HTMLElement>('[role="menuitem"]:not([disabled])') ?? [])
    const index = buttons.indexOf(document.activeElement as HTMLElement)
    const go = (i: number) => {
      e.preventDefault()
      buttons[(i + buttons.length) % buttons.length]?.focus()
    }
    if (e.key === 'ArrowDown') go(index + 1)
    else if (e.key === 'ArrowUp') go(index - 1)
    else if (e.key === 'Home') go(0)
    else if (e.key === 'End') go(buttons.length - 1)
  }

  return (
    <div ref={ref} role="menu" aria-label={label} onKeyDown={onKeyDown} className="flex flex-col py-1">
      {items.map((item, i) => (
        <button
          key={`${i}-${item.label}`}
          type="button"
          role="menuitem"
          disabled={item.disabled}
          onClick={() => onDone(item)}
          className={cx(
            'flex items-center gap-2.5 px-3.5 py-2 text-left text-sm font-medium outline-none transition-colors hover:bg-neutral-soft focus-visible:bg-neutral-soft disabled:opacity-40 pointer-coarse:py-3',
            item.danger ? 'text-danger' : 'text-foreground',
          )}
        >
          {item.icon && <Icon name={item.icon} className={cx('h-4 w-4', item.danger ? 'text-danger' : 'text-muted')} />}
          {item.label}
        </button>
      ))}
    </div>
  )
}
