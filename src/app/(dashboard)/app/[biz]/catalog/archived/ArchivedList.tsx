'use client'

import { useState, useTransition } from 'react'
import { useRouter } from 'next/navigation'
import { useTranslation } from '@/lib/i18n/provider'
import { fmt } from '@/lib/i18n/locale'
import type { CatalogItem } from '@/lib/catalog/schema'
import { priceLabel } from '@/lib/catalog/present'
import { deleteItem, setItemArchived } from '@/lib/catalog/actions'
import { Button } from '@/components/ui/Button'
import { Card } from '@/components/ui/Card'
import { ConfirmDialog } from '@/components/ui/ConfirmDialog'
import { EmptyState } from '@/components/ui/EmptyState'
import { Icon } from '@/components/ui/Icon'
import { useToast } from '@/components/ui/Toast'

/** Archived items: restore them to the catalog, or delete them for good. */
export function ArchivedList({ businessId, items }: { businessId: string; items: CatalogItem[] }) {
  const { m, locale } = useTranslation()
  const c = m.catalog
  const toast = useToast()
  const router = useRouter()
  const [pending, start] = useTransition()
  const [deleting, setDeleting] = useState<CatalogItem | null>(null)

  if (!items.length) {
    return (
      <Card>
        <EmptyState icon="archive" title={c.archivedEmpty} description={c.archivedHint} />
      </Card>
    )
  }

  return (
    <>
      <p className="mb-4 text-sm text-muted">{c.archivedHint}</p>
      <Card className="overflow-hidden">
        <ul className="divide-y divide-border">
          {items.map((item) => (
            <li key={item.id} className="flex flex-wrap items-center gap-3 px-4 py-3 sm:px-5">
              <span className="min-w-0 flex-1">
                <span className="block truncate font-semibold">{item.name}</span>
                <span className="block text-sm text-muted">{priceLabel(item, m, locale)}</span>
              </span>
              <span className="flex gap-2">
                <Button
                  size="sm"
                  variant="secondary"
                  disabled={pending}
                  onClick={() =>
                    start(async () => {
                      const result = await setItemArchived({ businessId, itemId: item.id, archived: false })
                      toast(result.ok ? c.restored : m.errors[result.error], result.ok ? 'success' : 'danger')
                      router.refresh()
                    })
                  }
                >
                  <Icon name="undo" className="h-4 w-4" />
                  {c.restore}
                </Button>
                <Button size="sm" variant="subtle" disabled={pending} onClick={() => setDeleting(item)} aria-label={`${c.deleteForever}: ${item.name}`}>
                  <Icon name="trash" className="h-4 w-4" />
                  <span className="max-sm:sr-only">{c.deleteForever}</span>
                </Button>
              </span>
            </li>
          ))}
        </ul>
      </Card>

      <ConfirmDialog
        open={deleting !== null}
        onClose={() => setDeleting(null)}
        title={fmt(c.deleteItemTitle, { name: deleting?.name ?? '' })}
        description={c.deleteItemBody}
        confirmLabel={c.deleteForever}
        cancelLabel={m.common.cancel}
        destructive
        busy={pending}
        onConfirm={() => {
          const target = deleting
          if (!target) return
          start(async () => {
            const result = await deleteItem({ businessId, itemId: target.id })
            setDeleting(null)
            toast(result.ok ? c.deleted : m.errors[result.error], result.ok ? 'success' : 'danger')
            router.refresh()
          })
        }}
      />
    </>
  )
}
