'use client'

import { useState, type ComponentProps } from 'react'
import { centsToInput, parseMoneyInput } from '@/lib/money'
import { cx } from './cx'
import { fieldClasses } from './Field'

/** A dollar amount field that reads and writes integer cents. */
export function MoneyInput({
  value,
  onChange,
  className,
  invalid,
  ...props
}: Omit<ComponentProps<'input'>, 'value' | 'onChange' | 'size'> & {
  value: number | null
  onChange: (cents: number | null) => void
  invalid?: boolean
}) {
  const [text, setText] = useState(centsToInput(value))
  const [lastValue, setLastValue] = useState(value)
  // Follow outside changes (e.g. a reset) without fighting the user's typing
  if (value !== lastValue) {
    setLastValue(value)
    if (parseMoneyInput(text) !== value) setText(centsToInput(value))
  }
  // Text that isn't a price clears the value, so a half-typed amount can't be saved silently
  const unparseable = text.trim() !== '' && parseMoneyInput(text) === null
  return (
    <span className={cx('relative inline-flex', className)}>
      <span className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-sm text-muted">$</span>
      <input
        inputMode="decimal"
        className={cx(fieldClasses({ invalid: invalid || unparseable }), 'w-full pl-7')}
        value={text}
        onChange={(e) => {
          setText(e.target.value)
          const cents = parseMoneyInput(e.target.value)
          setLastValue(cents)
          onChange(cents)
        }}
        {...props}
        aria-invalid={unparseable || props['aria-invalid']}
      />
    </span>
  )
}
