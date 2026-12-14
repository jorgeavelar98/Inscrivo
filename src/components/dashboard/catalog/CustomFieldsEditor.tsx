'use client'

import { useMessages } from '@/lib/i18n/provider'
import { CUSTOM_FIELD_TYPES, MAX_FILES_PER_QUESTION, newId, type CustomField, type CustomFieldType } from '@/lib/catalog/schema'
import { moveId } from '@/lib/catalog/present'
import { Button } from '@/components/ui/Button'
import { Input } from '@/components/ui/Field'
import { FormField, Switch } from '@/components/ui/Form'
import { Icon } from '@/components/ui/Icon'
import { IconButton } from '@/components/ui/IconButton'
import { MoveButtons } from '@/components/ui/MoveButtons'
import { Select } from '@/components/ui/Select'
import type { FieldErrors } from './OptionGroupFields'
import { orNull } from '@/lib/strings'


/** Questions customers answer when booking an item (intake): text, long text, file, code. */
export function CustomFieldsEditor({ fields, onChange, errors }: { fields: CustomField[]; onChange: (fields: CustomField[]) => void; errors: FieldErrors }) {
  const m = useMessages()
  const c = m.catalog
  const set = (id: string, patch: Partial<CustomField>) => onChange(fields.map((f) => (f.id === id ? { ...f, ...patch } : f)))
  const typeOptions = CUSTOM_FIELD_TYPES.map((t) => ({ value: t, label: c.questionTypes[t] }))

  return (
    <div className="flex flex-col gap-4">
      {fields.length === 0 && <p className="text-sm text-muted">{c.noQuestions}</p>}
      {fields.map((field, index) => (
        <section key={field.id} aria-label={field.label || `${c.questionLabel} ${index + 1}`} className="flex flex-col gap-4 rounded-2xl border border-border p-4">
          <div className="flex items-start gap-2">
            <FormField label={c.questionLabel} required error={errors[`customFields.${index}.label`]} className="min-w-0 flex-1">
              {(p) => <Input {...p} maxLength={100} placeholder={c.questionPlaceholder} value={field.label} onChange={(e) => set(field.id, { label: e.target.value })} />}
            </FormField>
            <div className="flex shrink-0 pt-6">
              <MoveButtons
                onMove={(d) => {
                  const order = moveId(fields.map((f) => f.id), field.id, d)
                  onChange(order.map((id) => fields.find((f) => f.id === id)!))
                }}
                canUp={index > 0}
                canDown={index < fields.length - 1}
                upLabel={c.moveUp}
                downLabel={c.moveDown}
              />
              <IconButton icon="trash" tone="danger" label={`${c.removeQuestion}: ${field.label || index + 1}`} onClick={() => onChange(fields.filter((f) => f.id !== field.id))} />
            </div>
          </div>
          <div className="grid gap-4 sm:grid-cols-2">
            <div className="flex flex-col gap-1.5">
              <span className="text-sm font-semibold text-foreground">{c.questionType}</span>
              <Select<CustomFieldType> aria-label={c.questionType} options={typeOptions} value={field.type} onChange={(type) => set(field.id, { type, maxLength: type === 'file_upload' ? null : field.maxLength })} />
            </div>
            {field.type === 'file_upload' ? (
              <div className="flex flex-col gap-1.5">
                <span className="text-sm font-semibold text-foreground">{c.maxFiles}</span>
                <Select<string>
                  aria-label={c.maxFiles}
                  options={Array.from({ length: MAX_FILES_PER_QUESTION }, (_, i) => ({ value: String(i + 1), label: String(i + 1) }))}
                  value={String(field.maxFiles)}
                  onChange={(v) => set(field.id, { maxFiles: Number(v) })}
                />
              </div>
            ) : (
              <FormField label={c.maxLength}>
                {(p) => (
                  <Input {...p} type="number" inputMode="numeric" min={1} max={5000} value={field.maxLength ?? ''}
                    onChange={(e) => set(field.id, { maxLength: e.target.value ? Math.min(5000, Math.max(1, Math.round(Number(e.target.value)) || 1)) : null })} />
                )}
              </FormField>
            )}
          </div>
          <FormField label={c.helpText}>
            {(p) => <Input {...p} maxLength={300} value={field.helpText ?? ''} onChange={(e) => set(field.id, { helpText: orNull(e.target.value) })} />}
          </FormField>
          <Switch checked={field.required} onCheckedChange={(required) => set(field.id, { required })} label={c.requiredQuestion} />
        </section>
      ))}
      <div>
        <Button size="sm" variant="secondary" disabled={fields.length >= 20}
          onClick={() => onChange([...fields, { id: newId('f'), label: '', type: 'text', required: false, placeholder: null, helpText: null, maxLength: null, maxFiles: 1 }])}>
          <Icon name="plus" className="h-4 w-4" />
          {c.addQuestion}
        </Button>
      </div>
    </div>
  )
}
