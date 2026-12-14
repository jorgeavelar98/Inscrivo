'use client'

import { useState, useTransition } from 'react'
import { useRouter } from 'next/navigation'
import { useTranslation } from '@/lib/i18n/provider'
import { fmt } from '@/lib/i18n/locale'
import type { OptionGroup, OptionGroupTemplate } from '@/lib/catalog/schema'
import { deltaLabel } from '@/lib/catalog/present'
import { deleteTemplate, saveTemplate } from '@/lib/catalog/actions'
import { fieldErrorsUnder } from '@/lib/actions'
import { ActionMenu } from '@/components/ui/ActionMenu'
import { Button } from '@/components/ui/Button'
import { Card } from '@/components/ui/Card'
import { ConfirmDialog } from '@/components/ui/ConfirmDialog'
import { EmptyState } from '@/components/ui/EmptyState'
import { Icon } from '@/components/ui/Icon'
import { Modal } from '@/components/ui/Modal'
import { useToast } from '@/components/ui/Toast'
import { OptionGroupFields, emptyGroup, type FieldErrors } from '@/components/dashboard/catalog/OptionGroupFields'

type Editing = { templateId: string | null; group: OptionGroup }

/** Reusable option groups: create, edit and delete. Items copy them via "Add from template". */
export function TemplatesEditor({ businessId, templates, showDuration }: { businessId: string; templates: OptionGroupTemplate[]; showDuration: boolean }) {
  const { m, locale } = useTranslation()
  const c = m.catalog
  const toast = useToast()
  const router = useRouter()
  const [pending, start] = useTransition()
  const [editing, setEditing] = useState<Editing | null>(null)
  const [errors, setErrors] = useState<FieldErrors>({})
  const [deleting, setDeleting] = useState<OptionGroupTemplate | null>(null)

  function open(next: Editing) {
    setErrors({})
    setEditing(next)
  }

  function save() {
    if (!editing) return
    start(async () => {
      const result = await saveTemplate({ businessId, templateId: editing.templateId, definition: editing.group })
      if (result.ok) {
        toast(m.common.saved)
        setEditing(null)
        router.refresh()
      } else {
        setErrors(fieldErrorsUnder(result.fieldErrors, 'definition'))
        toast(m.errors[result.error], 'danger')
      }
    })
  }

  return (
    <>
      <p className="mb-4 max-w-2xl text-sm text-muted">{c.templatesHint}</p>
      <div className="mb-6">
        <Button variant="dark" onClick={() => open({ templateId: null, group: emptyGroup() })}>
          <Icon name="plus" className="h-4 w-4" />
          {c.newTemplate}
        </Button>
      </div>

      {templates.length === 0 ? (
        <Card>
          <EmptyState icon="copy" title={c.noTemplates} description={c.templatesEmpty} />
        </Card>
      ) : (
        <div className="grid gap-4 md:grid-cols-2">
          {templates.map((t) => (
            <Card key={t.id} className="p-5">
              <div className="flex items-start gap-2">
                <div className="min-w-0 flex-1">
                  <h2 className="truncate font-bold text-primary">{t.definition.name}</h2>
                  <p className="text-sm text-muted">
                    {[t.definition.maxSelect === 1 ? c.single : c.multiple, t.definition.required ? c.requiredGroup : null, fmt(c.nChoices, { n: t.definition.options.length })]
                      .filter(Boolean)
                      .join(' · ')}
                  </p>
                </div>
                <ActionMenu
                  label={fmt(c.actionsFor, { name: t.definition.name })}
                  items={[
                    { label: m.common.edit, icon: 'edit', onSelect: () => open({ templateId: t.id, group: t.definition }) },
                    { label: c.deleteTemplate, icon: 'trash', danger: true, onSelect: () => setDeleting(t) },
                  ]}
                />
              </div>
              <ul className="mt-3 flex flex-wrap gap-1.5">
                {t.definition.options.map((o) => (
                  <li key={o.id} className="rounded-full bg-neutral-soft px-2.5 py-0.5 text-xs font-medium">
                    {o.label}
                    {deltaLabel(o.priceDeltaCents, locale) && <span className="ml-1 text-muted">{deltaLabel(o.priceDeltaCents, locale)}</span>}
                  </li>
                ))}
              </ul>
            </Card>
          ))}
        </div>
      )}

      <Modal
        closeLabel={m.common.close}
        open={editing !== null}
        onClose={() => setEditing(null)}
        title={editing?.templateId ? c.editTemplate : c.newTemplate}
        className="max-w-2xl"
        footer={
          <>
            <Button variant="subtle" onClick={() => setEditing(null)} disabled={pending}>{m.common.cancel}</Button>
            <Button variant="dark" onClick={save} disabled={pending}>{pending ? m.common.saving : m.common.save}</Button>
          </>
        }
      >
        {editing && (
          <div className="pb-2">
            <OptionGroupFields group={editing.group} onChange={(group) => setEditing({ ...editing, group })} showDuration={showDuration} errors={errors} />
          </div>
        )}
      </Modal>

      <ConfirmDialog
        open={deleting !== null}
        onClose={() => setDeleting(null)}
        title={fmt(c.deleteTemplateTitle, { name: deleting?.definition.name ?? '' })}
        description={c.deleteTemplateBody}
        confirmLabel={c.deleteTemplate}
        cancelLabel={m.common.cancel}
        destructive
        busy={pending}
        onConfirm={() => {
          const target = deleting
          if (!target) return
          start(async () => {
            const result = await deleteTemplate({ businessId, templateId: target.id })
            setDeleting(null)
            toast(result.ok ? c.deleted : m.errors[result.error], result.ok ? 'success' : 'danger')
            router.refresh()
          })
        }}
      />
    </>
  )
}
