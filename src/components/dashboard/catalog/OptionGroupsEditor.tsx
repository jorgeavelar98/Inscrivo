'use client'

import { useMessages } from '@/lib/i18n/provider'
import { fmt } from '@/lib/i18n/locale'
import { newId, type OptionGroup, type OptionGroupTemplate } from '@/lib/catalog/schema'
import { moveId } from '@/lib/catalog/present'
import { ActionMenu } from '@/components/ui/ActionMenu'
import { Button } from '@/components/ui/Button'
import { Icon } from '@/components/ui/Icon'
import { MoveButtons } from '@/components/ui/MoveButtons'
import { OptionGroupFields, emptyGroup, type FieldErrors } from './OptionGroupFields'

/** A copy of a template for one item: fresh group id so it can't clash with the item's others. */
export function groupFromTemplate(template: OptionGroupTemplate, taken: string[]): OptionGroup {
  let id = newId('g')
  while (taken.includes(id)) id = newId('g')
  return { ...template.definition, id, options: template.definition.options.map((o) => ({ ...o })) }
}

/** An item's option groups: add (blank or from a template), reorder, remove, save as template. */
export function OptionGroupsEditor({
  groups,
  onChange,
  showDuration,
  templates,
  onSaveTemplate,
  errors,
}: {
  groups: OptionGroup[]
  onChange: (groups: OptionGroup[]) => void
  showDuration: boolean
  templates: OptionGroupTemplate[]
  onSaveTemplate: (group: OptionGroup) => void
  errors: FieldErrors
}) {
  const m = useMessages()
  const c = m.catalog

  return (
    <div className="flex flex-col gap-4">
      {groups.length === 0 && <p className="text-sm text-muted">{c.noGroups}</p>}
      {groups.map((group, index) => (
        <section key={group.id} aria-label={group.name || fmt(c.groupN, { n: index + 1 })} className="rounded-2xl border border-border p-4">
          <div className="mb-3 flex items-center gap-2">
            <h3 className="min-w-0 flex-1 truncate font-semibold text-primary">{group.name || fmt(c.groupN, { n: index + 1 })}</h3>
            <MoveButtons
              onMove={(d) => {
                const order = moveId(groups.map((g) => g.id), group.id, d)
                onChange(order.map((id) => groups.find((g) => g.id === id)!))
              }}
              canUp={index > 0}
              canDown={index < groups.length - 1}
              upLabel={c.moveUp}
              downLabel={c.moveDown}
            />
            <ActionMenu
              label={fmt(c.actionsFor, { name: group.name || fmt(c.groupN, { n: index + 1 }) })}
              items={[
                { label: c.saveAsTemplate, icon: 'copy', onSelect: () => onSaveTemplate(group), disabled: !group.name.trim() || group.options.some((o) => !o.label.trim()) },
                { label: c.removeGroup, icon: 'trash', danger: true, onSelect: () => onChange(groups.filter((g) => g.id !== group.id)) },
              ]}
            />
          </div>
          <OptionGroupFields
            group={group}
            onChange={(next) => onChange(groups.map((g) => (g.id === group.id ? next : g)))}
            showDuration={showDuration}
            errors={errors}
            errorPrefix={`optionGroups.${index}`}
          />
        </section>
      ))}
      <div className="flex flex-wrap gap-2">
        <Button size="sm" variant="secondary" onClick={() => onChange([...groups, emptyGroup()])} disabled={groups.length >= 20}>
          <Icon name="plus" className="h-4 w-4" />
          {c.addGroup}
        </Button>
        <ActionMenu
          label={c.addFromTemplate}
          button={{ text: c.addFromTemplate, icon: 'copy' }}
          items={
            templates.length
              ? templates.map((t) => ({
                  label: `${t.definition.name} (${fmt(c.nChoices, { n: t.definition.options.length })})`,
                  onSelect: () => onChange([...groups, groupFromTemplate(t, groups.map((g) => g.id))]),
                }))
              : [{ label: c.noTemplates, onSelect: () => {}, disabled: true }]
          }
        />
      </div>
    </div>
  )
}
