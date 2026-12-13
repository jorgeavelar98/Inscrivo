'use client'

import Link from 'next/link'
import { useState, useTransition } from 'react'
import { useRouter } from 'next/navigation'
import { useTranslation } from '@/lib/i18n/provider'
import { fmt } from '@/lib/i18n/locale'
import { mediaUrl } from '@/lib/media'
import type { ActionResult } from '@/lib/actions'
import type { CatalogCategory, CatalogItem } from '@/lib/catalog/schema'
import { durationLabel, groupCatalog, moveId, priceLabel } from '@/lib/catalog/present'
import {
  deleteCategory,
  duplicateItem,
  reorderCategories,
  reorderItems,
  setItemArchived,
  setItemFlags,
} from '@/lib/catalog/actions'
import { Badge } from '@/components/ui/Badge'
import { Button, ButtonLink } from '@/components/ui/Button'
import { Card } from '@/components/ui/Card'
import { ConfirmDialog } from '@/components/ui/ConfirmDialog'
import { EmptyState } from '@/components/ui/EmptyState'
import { Icon } from '@/components/ui/Icon'
import { ActionMenu } from '@/components/ui/ActionMenu'
import { MoveButtons } from '@/components/ui/MoveButtons'
import { useToast } from '@/components/ui/Toast'
import { CategoryDialog } from './CategoryDialog'

/**
 * The catalog at a glance: categories in order, each with its items. Reordering is optimistic
 * (the list moves at once, the server catches up); everything else saves and refreshes.
 */
export function CatalogBoard({
  businessId,
  slug,
  categories: initialCategories,
  items: initialItems,
}: {
  businessId: string
  slug: string
  categories: CatalogCategory[]
  items: CatalogItem[]
}) {
  const { m, locale } = useTranslation()
  const c = m.catalog
  const toast = useToast()
  const router = useRouter()
  const [pending, start] = useTransition()

  // Local copies for optimistic reordering, re-synced whenever the server sends new data
  const [source, setSource] = useState({ initialCategories, initialItems })
  const [categories, setCategories] = useState(initialCategories)
  const [items, setItems] = useState(initialItems)
  if (source.initialCategories !== initialCategories || source.initialItems !== initialItems) {
    setSource({ initialCategories, initialItems })
    setCategories(initialCategories)
    setItems(initialItems)
  }

  const [editing, setEditing] = useState<CatalogCategory | 'new' | null>(null)
  const [deleting, setDeleting] = useState<CatalogCategory | null>(null)
  const sections = groupCatalog(categories, items, 'editor')
  const base = `/${slug}/catalog`

  function run(action: () => Promise<ActionResult<unknown>>, success?: string) {
    start(async () => {
      const result = await action()
      if (result.ok) {
        if (success) toast(success)
      } else {
        toast(m.errors[result.error], 'danger')
      }
      router.refresh()
    })
  }

  function moveCategory(id: string, direction: -1 | 1) {
    const ids = moveId(sections.flatMap((s) => (s.category ? [s.category.id] : [])), id, direction)
    setCategories((list) => list.map((cat) => ({ ...cat, sort: ids.indexOf(cat.id) })))
    run(() => reorderCategories({ businessId, ids }))
  }

  function moveItem(sectionItems: CatalogItem[], id: string, direction: -1 | 1) {
    const ids = moveId(sectionItems.map((i) => i.id), id, direction)
    setItems((list) => list.map((i) => (ids.includes(i.id) ? { ...i, sort: ids.indexOf(i.id) } : i)))
    run(() => reorderItems({ businessId, ids }))
  }

  const newItemHref = (categoryId?: string) => `${base}/items/new${categoryId ? `?category=${categoryId}` : ''}`

  const toolbar = (
    <div className="mb-6 flex flex-wrap gap-2">
      <ButtonLink href={newItemHref()} variant="dark">
        <Icon name="plus" className="h-4 w-4" />
        {c.addItem}
      </ButtonLink>
      <Button variant="secondary" onClick={() => setEditing('new')}>
        <Icon name="plus" className="h-4 w-4" />
        {c.addCategory}
      </Button>
    </div>
  )

  return (
    <>
      {toolbar}

      {sections.length === 0 ? (
        <Card>
          <EmptyState icon="list" title={c.emptyTitle} description={c.emptyBody} action={<ButtonLink href={newItemHref()} variant="dark">{c.addItem}</ButtonLink>} />
        </Card>
      ) : (
        <div className="space-y-6">
          {sections.map((section, sectionIndex) => {
            const cat = section.category
            const categoryCount = sections.filter((s) => s.category).length
            return (
              <Card key={cat?.id ?? 'other'} className="overflow-hidden">
                <div className="flex items-center gap-2 border-b border-border bg-surface/60 px-4 py-3 sm:px-5">
                  <div className="min-w-0 flex-1">
                    <h2 className="flex flex-wrap items-center gap-2 text-lg font-bold text-primary">
                      <span className="truncate">{cat?.name ?? c.uncategorized}</span>
                      {cat && !cat.isActive && <Badge tone="warning"><Icon name="eyeOff" className="h-3 w-3" />{c.badgeHidden}</Badge>}
                    </h2>
                    {cat?.description && <p className="truncate text-sm text-muted">{cat.description}</p>}
                  </div>
                  {cat && (
                    <>
                      <MoveButtons
                        onMove={(d) => moveCategory(cat.id, d)}
                        canUp={sectionIndex > 0}
                        canDown={sectionIndex < categoryCount - 1}
                        upLabel={`${c.moveUp}: ${cat.name}`}
                        downLabel={`${c.moveDown}: ${cat.name}`}
                        disabled={pending}
                      />
                      <ActionMenu
                        label={fmt(c.actionsFor, { name: cat.name })}
                        items={[
                          { label: m.common.edit, icon: 'edit', onSelect: () => setEditing(cat) },
                          { label: c.addItem, icon: 'plus', onSelect: () => router.push(newItemHref(cat.id)) },
                          { label: c.deleteCategory, icon: 'trash', danger: true, onSelect: () => setDeleting(cat) },
                        ]}
                      />
                    </>
                  )}
                </div>

                {section.items.length === 0 ? (
                  <div className="flex flex-wrap items-center justify-between gap-3 px-5 py-5 text-sm text-muted">
                    {c.emptyCategory}
                    <ButtonLink href={newItemHref(cat?.id)} size="sm" variant="secondary">
                      <Icon name="plus" className="h-4 w-4" />
                      {cat ? fmt(c.addItemTo, { category: cat.name }) : c.addItem}
                    </ButtonLink>
                  </div>
                ) : (
                  <ul className="divide-y divide-border">
                    {section.items.map((item, index) => (
                      <ItemRow
                        key={item.id}
                        item={item}
                        href={`${base}/items/${item.id}`}
                        canUp={index > 0}
                        canDown={index < section.items.length - 1}
                        pending={pending}
                        onMove={(d) => moveItem(section.items, item.id, d)}
                        onDuplicate={() => run(() => duplicateItem({ businessId, itemId: item.id, copySuffix: c.copySuffix }), c.duplicated)}
                        onToggleListed={() => run(() => setItemFlags({ businessId, itemId: item.id, flags: { isVisible: !item.isVisible } }), m.common.saved)}
                        onArchive={() => run(() => setItemArchived({ businessId, itemId: item.id, archived: true }), c.archivedToast)}
                        locale={locale}
                      />
                    ))}
                  </ul>
                )}
              </Card>
            )
          })}
        </div>
      )}

      <CategoryDialog
        businessId={businessId}
        category={editing === 'new' ? null : editing}
        open={editing !== null}
        onClose={() => setEditing(null)}
      />

      <ConfirmDialog
        open={deleting !== null}
        onClose={() => setDeleting(null)}
        title={fmt(c.deleteCategoryTitle, { name: deleting?.name ?? '' })}
        description={(() => {
          const count = deleting ? items.filter((i) => i.categoryId === deleting.id).length : 0
          return count ? fmt(c.deleteCategoryWithItems, { n: count }) : c.deleteCategoryEmpty
        })()}
        confirmLabel={c.deleteCategory}
        cancelLabel={m.common.cancel}
        destructive
        busy={pending}
        onConfirm={() => {
          const target = deleting
          if (!target) return
          start(async () => {
            const result = await deleteCategory({ businessId, categoryId: target.id })
            setDeleting(null)
            toast(result.ok ? m.catalog.deleted : m.errors[result.error], result.ok ? 'success' : 'danger')
            router.refresh()
          })
        }}
      />
    </>
  )
}

function ItemRow({
  item,
  href,
  canUp,
  canDown,
  pending,
  onMove,
  onDuplicate,
  onToggleListed,
  onArchive,
  locale,
}: {
  item: CatalogItem
  href: string
  canUp: boolean
  canDown: boolean
  pending: boolean
  onMove: (direction: -1 | 1) => void
  onDuplicate: () => void
  onToggleListed: () => void
  onArchive: () => void
  locale: string
}) {
  const { m } = useTranslation()
  const c = m.catalog
  const router = useRouter()
  const cover = mediaUrl(item.photos[0]?.path)
  const duration = item.bookingMode === 'appointment' ? durationLabel(item.durationMin, m) : null

  return (
    <li className="flex items-center gap-3 px-4 py-3 sm:px-5">
      <Link href={href} className="flex min-w-0 flex-1 items-center gap-3 rounded-lg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent">
        <span className="flex h-12 w-12 shrink-0 items-center justify-center overflow-hidden rounded-lg bg-neutral-soft text-muted">
          {cover ? (
            // eslint-disable-next-line @next/next/no-img-element -- owner uploads; thumbnails
            <img src={cover} alt="" className="h-full w-full object-cover" loading="lazy" />
          ) : (
            <Icon name="image" className="h-5 w-5" />
          )}
        </span>
        <span className="min-w-0 flex-1">
          <span className="flex flex-wrap items-center gap-1.5">
            <span className="truncate font-semibold text-foreground">{item.name}</span>
            {item.featured && <Badge tone="highlight"><Icon name="star" className="h-3 w-3" />{c.badgeFeatured}</Badge>}
            {!item.isActive && <Badge tone="warning">{c.badgeInactive}</Badge>}
            {item.isActive && !item.isVisible && <Badge tone="neutral"><Icon name="eyeOff" className="h-3 w-3" />{c.badgeHidden}</Badge>}
          </span>
          <span className="block truncate text-sm text-muted">
            {[priceLabel(item, m, locale), duration, c.bookingModes[item.bookingMode]].filter(Boolean).join(' · ')}
          </span>
        </span>
      </Link>
      <MoveButtons
        onMove={onMove}
        canUp={canUp}
        canDown={canDown}
        upLabel={`${c.moveUp}: ${item.name}`}
        downLabel={`${c.moveDown}: ${item.name}`}
        disabled={pending}
        className="max-sm:hidden"
      />
      <ActionMenu
        label={fmt(c.actionsFor, { name: item.name })}
        items={[
          { label: m.common.edit, icon: 'edit', onSelect: () => router.push(href) },
          // On phones the move buttons live in this menu to keep rows roomy
          ...(canUp ? [{ label: c.moveUp, icon: 'arrowUp' as const, onSelect: () => onMove(-1) }] : []),
          ...(canDown ? [{ label: c.moveDown, icon: 'arrowDown' as const, onSelect: () => onMove(1) }] : []),
          { label: c.duplicate, icon: 'copy', onSelect: onDuplicate },
          { label: item.isVisible ? c.hideFromSite : c.showOnSite, icon: item.isVisible ? 'eyeOff' : 'eye', onSelect: onToggleListed },
          { label: c.archive, icon: 'archive', danger: true, onSelect: onArchive },
        ]}
      />
    </li>
  )
}
