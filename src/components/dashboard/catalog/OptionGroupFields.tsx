'use client'

import { useMessages } from '@/lib/i18n/provider'
import { newId, type Option, type OptionGroup } from '@/lib/catalog/schema'
import { moveId } from '@/lib/catalog/present'
import { Button } from '@/components/ui/Button'
import { Input } from '@/components/ui/Field'
import { FormField, Switch } from '@/components/ui/Form'
import { Icon } from '@/components/ui/Icon'
import { MoneyInput } from '@/components/ui/MoneyInput'
import { MoveButtons } from '@/components/ui/MoveButtons'
import { SegmentedControl } from '@/components/ui/SegmentedControl'

export type FieldErrors = Record<string, string[] | undefined>

export function emptyOption(): Option {
  return { id: newId('o'), label: '', priceDeltaCents: 0, durationDeltaMin: 0 }
}

export function emptyGroup(): OptionGroup {
  return { id: newId('g'), name: '', required: false, minSelect: 0, maxSelect: 1, options: [emptyOption()] }
}

const intOrNull = (text: string) => (text.trim() === '' ? null : Math.max(0, Math.round(Number(text)) || 0))

/**
 * The fields of one option group: name, one-or-several, required, and its choices with their
 * price and (for appointments) time. Shared by the item editor and the templates page.
 * `errorPrefix` is the group's path in the server's field errors ("optionGroups.0").
 */
export function OptionGroupFields({
  group,
  onChange,
  showDuration,
  errors = {},
  errorPrefix = '',
}: {
  group: OptionGroup
  onChange: (group: OptionGroup) => void
  showDuration: boolean
  errors?: FieldErrors
  errorPrefix?: string
}) {
  const m = useMessages()
  const c = m.catalog
  const err = (key: string) => errors[errorPrefix ? `${errorPrefix}.${key}` : key]
  const multiple = group.maxSelect !== 1
  const columns = showDuration ? 'sm:grid-cols-[minmax(0,1fr)_7rem_6rem]' : 'sm:grid-cols-[minmax(0,1fr)_7rem]'
  const set = (patch: Partial<OptionGroup>) => onChange({ ...group, ...patch })
  const setOption = (id: string, patch: Partial<Option>) => set({ options: group.options.map((o) => (o.id === id ? { ...o, ...patch } : o)) })

  return (
    <div className="flex flex-col gap-4">
      <FormField label={c.groupName} required error={err('name')}>
        {(p) => <Input {...p} maxLength={100} placeholder={c.groupNamePlaceholder} value={group.name} onChange={(e) => set({ name: e.target.value })} />}
      </FormField>

      <div className="flex flex-wrap items-end gap-x-6 gap-y-4">
        <div className="flex flex-col gap-1.5">
          <span className="text-sm font-semibold text-foreground">{c.selection}</span>
          <SegmentedControl
            label={c.selection}
            value={multiple ? 'multiple' : 'single'}
            onChange={(v) => set({ maxSelect: v === 'single' ? 1 : null, minSelect: group.required ? 1 : 0 })}
            options={[
              { value: 'single', label: c.single },
              { value: 'multiple', label: c.multiple },
            ]}
          />
        </div>
        {multiple && (
          <FormField label={c.maxChoices} error={err('maxSelect')} className="w-36">
            {(p) => (
              <Input
                {...p}
                type="number"
                inputMode="numeric"
                min={1}
                max={group.options.length}
                value={group.maxSelect ?? ''}
                onChange={(e) => {
                  const n = intOrNull(e.target.value)
                  set({ maxSelect: n === null || n === 0 ? null : n })
                }}
              />
            )}
          </FormField>
        )}
      </div>

      <Switch
        checked={group.required}
        onCheckedChange={(required) => set({ required, minSelect: required ? 1 : 0 })}
        label={c.requiredGroup}
        description={c.requiredGroupHint}
      />

      <fieldset className="flex flex-col gap-2">
        <legend className="mb-1.5 text-sm font-semibold text-foreground">{c.choices}</legend>
        <div aria-hidden="true" className="hidden items-center gap-2 px-3 text-xs font-medium text-muted sm:flex">
          <div className={`grid flex-1 gap-2 ${columns}`}>
            <span>{c.choiceLabel}</span>
            <span>{c.priceDelta}</span>
            {showDuration && <span>{c.durationDelta}</span>}
          </div>
          <span className="w-[6.75rem] shrink-0" />
        </div>
        <ol className="flex flex-col gap-2">
          {group.options.map((option, index) => (
            <li key={option.id} className="rounded-xl border border-border bg-surface/60 p-3">
              <div className="flex items-start gap-2">
                <div className={`grid min-w-0 flex-1 gap-2 ${columns}`}>
                  <Input
                    aria-label={`${c.choiceLabel} ${index + 1}`}
                    aria-invalid={err(`options.${index}.label`) ? true : undefined}
                    invalid={Boolean(err(`options.${index}.label`))}
                    maxLength={100}
                    placeholder={c.choicePlaceholder}
                    value={option.label}
                    onChange={(e) => setOption(option.id, { label: e.target.value })}
                  />
                  <div className="grid grid-cols-2 gap-2 sm:contents">
                    <label className="flex flex-col gap-1 text-xs font-medium text-muted sm:block">
                      <span className="sm:sr-only">{c.priceDelta}</span>
                      <MoneyInput
                        aria-label={`${c.priceDelta} (${option.label || index + 1})`}
                        value={option.priceDeltaCents}
                        onChange={(cents) => setOption(option.id, { priceDeltaCents: cents ?? 0 })}
                        className="w-full"
                      />
                    </label>
                    {showDuration && (
                      <label className="flex flex-col gap-1 text-xs font-medium text-muted sm:block">
                        <span className="sm:sr-only">{c.durationDelta}</span>
                        <Input
                          aria-label={`${c.durationDelta} (${option.label || index + 1})`}
                          type="number"
                          inputMode="numeric"
                          min={0}
                          max={600}
                          step={5}
                          placeholder="0"
                          className="w-full"
                          value={option.durationDeltaMin || ''}
                          onChange={(e) => setOption(option.id, { durationDeltaMin: intOrNull(e.target.value) ?? 0 })}
                        />
                      </label>
                    )}
                  </div>
                </div>
                <div className="flex shrink-0 flex-col items-center sm:flex-row">
                  <MoveButtons
                    onMove={(d) => {
                      const order = moveId(group.options.map((o) => o.id), option.id, d)
                      set({ options: order.map((id) => group.options.find((o) => o.id === id)!) })
                    }}
                    canUp={index > 0}
                    canDown={index < group.options.length - 1}
                    upLabel={c.moveUp}
                    downLabel={c.moveDown}
                    className="max-sm:hidden"
                  />
                  <button
                    type="button"
                    aria-label={`${c.removeChoice} ${option.label || index + 1}`}
                    disabled={group.options.length <= 1}
                    onClick={() => set({ options: group.options.filter((o) => o.id !== option.id) })}
                    className="inline-flex h-9 w-9 items-center justify-center rounded-full text-muted hover:bg-danger-soft hover:text-danger disabled:opacity-25 pointer-coarse:h-11 pointer-coarse:w-11"
                  >
                    <Icon name="x" className="h-4 w-4" />
                  </button>
                </div>
              </div>
            </li>
          ))}
        </ol>
        <div>
          <Button size="sm" variant="subtle" onClick={() => set({ options: [...group.options, emptyOption()] })} disabled={group.options.length >= 50}>
            <Icon name="plus" className="h-4 w-4" />
            {c.addChoice}
          </Button>
        </div>
      </fieldset>
    </div>
  )
}
