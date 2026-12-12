'use client'

import { cx } from '@/components/ui/cx'
import { Icon } from '@/components/ui/Icon'
import { OptionList } from '@/components/ui/OptionList'
import { popoverPanelClasses, usePopover } from '@/components/ui/Popover'
import { toneBadgeClasses, toneDotClasses, type Tone } from '@/components/ui/tones'

/** A status dropdown whose button is the colored badge itself (lead status, client lifecycle, …). */
export default function BadgeSelect<T extends string>({
  value,
  options,
  labels,
  tones,
  onChange,
  label,
}: {
  value: T
  options: readonly T[]
  labels: Record<T, string>
  tones: Record<T, Tone>
  onChange: (value: T) => void
  /** Accessible name, e.g. "Lead status" */
  label: string
}) {
  const pop = usePopover()

  return (
    <div {...pop.rootProps} className="relative inline-block">
      <button
        type="button"
        {...pop.triggerProps}
        aria-haspopup="listbox"
        aria-label={`${label}: ${labels[value] ?? value}`}
        className={cx(
          'inline-flex cursor-pointer items-center gap-1 rounded-full py-1 pointer-coarse:py-2 pl-2.5 pr-2 text-xs font-semibold whitespace-nowrap ring-1 ring-inset transition-shadow focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent',
          toneBadgeClasses[tones[value] ?? 'neutral'],
        )}
      >
        {labels[value] ?? value}
        <Icon name="chevronDown" className={cx('h-3.5 w-3.5 transition-transform', pop.open && 'rotate-180')} />
      </button>

      <div {...pop.panelProps} className={popoverPanelClasses}>
        {pop.open && (
          <OptionList
            label={label}
            value={value}
            options={options.map((o) => ({ value: o, label: labels[o] }))}
            renderOption={(option) => (
              <span className="inline-flex items-center gap-2">
                <span aria-hidden="true" className={cx('h-2 w-2 rounded-full', toneDotClasses[tones[option.value] ?? 'neutral'])} />
                {option.label}
              </span>
            )}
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
