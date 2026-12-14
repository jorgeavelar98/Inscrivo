'use client'

import { useState, useTransition } from 'react'
import { useRouter } from 'next/navigation'
import { useMessages } from '@/lib/i18n/provider'
import { createCategory, updateCategory } from '@/lib/catalog/actions'
import type { CatalogCategory } from '@/lib/catalog/schema'
import { Modal } from '@/components/ui/Modal'
import { Button } from '@/components/ui/Button'
import { Input } from '@/components/ui/Field'
import { FormField, Switch, Textarea } from '@/components/ui/Form'
import { useToast } from '@/components/ui/Toast'

/** Create (category null) or edit a category: name, description and whether the site shows it. */
export function CategoryDialog({
  businessId,
  category,
  open,
  onClose,
}: {
  businessId: string
  category: CatalogCategory | null
  open: boolean
  onClose: () => void
}) {
  const m = useMessages()
  return (
    <Modal closeLabel={m.common.close} open={open} onClose={onClose} title={category ? m.catalog.renameCategory : m.catalog.newCategory}>
      {/* Mounted only while open, so the fields start from the category each time */}
      <CategoryForm businessId={businessId} category={category} onDone={onClose} />
    </Modal>
  )
}

function CategoryForm({ businessId, category, onDone }: { businessId: string; category: CatalogCategory | null; onDone: () => void }) {
  const m = useMessages()
  const c = m.catalog
  const toast = useToast()
  const router = useRouter()
  const [name, setName] = useState(category?.name ?? '')
  const [description, setDescription] = useState(category?.description ?? '')
  const [isActive, setIsActive] = useState(category?.isActive ?? true)
  const [error, setError] = useState<string | null>(null)
  const [pending, start] = useTransition()

  function submit(e: React.FormEvent) {
    e.preventDefault()
    setError(null)
    const values = { name: name.trim(), description: description.trim() || null, isActive }
    start(async () => {
      const result = category
        ? await updateCategory({ businessId, categoryId: category.id, category: values })
        : await createCategory({ businessId, category: values })
      if (!result.ok) {
        setError(result.fieldErrors?.['category.name']?.[0] ? m.errors.invalid : m.errors[result.error])
        return
      }
      toast(m.common.saved)
      router.refresh()
      onDone()
    })
  }

  return (
    <form onSubmit={submit} className="flex flex-col gap-5 pb-2">
      <FormField label={c.categoryName} required error={error}>
        {(p) => <Input {...p} autoFocus required maxLength={100} placeholder={c.categoryNamePlaceholder} value={name} onChange={(e) => setName(e.target.value)} />}
      </FormField>
      <FormField label={c.categoryDescription}>
        {(p) => <Textarea {...p} rows={2} maxLength={500} value={description} onChange={(e) => setDescription(e.target.value)} />}
      </FormField>
      <Switch checked={isActive} onCheckedChange={setIsActive} label={c.categoryVisible} description={c.categoryVisibleHint} />
      <div className="flex justify-end gap-2 border-t border-border pt-4">
        <Button variant="subtle" onClick={onDone} disabled={pending}>{m.common.cancel}</Button>
        <Button type="submit" variant="dark" disabled={pending || !name.trim()}>{pending ? m.common.saving : m.common.save}</Button>
      </div>
    </form>
  )
}
