'use client'

import { useState, type ReactNode } from 'react'
import { useMessages } from '@/lib/i18n/provider'
import { fmt } from '@/lib/i18n/locale'
import { moveItem } from '@/lib/arrays'
import { Button } from '@/components/ui/Button'
import { Icon } from '@/components/ui/Icon'
import { MoveButtons } from '@/components/ui/MoveButtons'
import { cx } from '@/components/ui/cx'

/**
 * Stable React keys for a list whose items have no ids, so inputs keep focus and state while rows
 * move. Keys follow moves and removals made through the editor; rows added elsewhere (e.g. by an
 * upload) get fresh keys at the end.
 */
function useRowKeys(length: number) {
  const [rows, setRows] = useState(() => ({ keys: Array.from({ length }, (_, i) => i), next: length }))
  let { keys } = rows
  if (keys.length !== length) {
    // Adjusting state while rendering, as React allows for derived state
    const added = Math.max(0, length - keys.length)
    keys = keys.length > length ? keys.slice(0, length) : [...keys, ...Array.from({ length: added }, (_, i) => rows.next + i)]
    setRows({ keys, next: rows.next + added })
  }
  const update = (next: number[]) => setRows((r) => ({ ...r, keys: next }))
  return { keys, update }
}

/**
 * An editable list of records: each row is a card with the caller's fields, up/down buttons and
 * remove. Used by the Website tabs (reviews, ratings, gallery, before/after, highlights,
 * credentials); `newItem` adds an "Add" button (leave it out when rows come from elsewhere, such
 * as photo uploads).
 */
export function ListEditor<T>({
  items,
  onChange,
  renderItem,
  itemLabel,
  newItem,
  addLabel,
  max,
  empty,
  layout = 'list',
  footer,
}: {
  items: T[]
  /**
   * Receives an updater rather than the new list, so changes that land later (an upload finishing)
   * apply to the latest rows instead of overwriting each other.
   */
  onChange: (update: (items: T[]) => T[]) => void
  /** The row's fields; `update` merges a patch into that row */
  renderItem: (item: T, update: (patch: Partial<T>) => void, index: number) => ReactNode
  /** A short name for the row, used in its heading and the move/remove labels */
  itemLabel: (item: T, index: number) => string
  newItem?: () => T
  addLabel?: string
  max?: number
  /** Shown when the list is empty */
  empty?: ReactNode
  /** 'grid' puts compact rows (e.g. photos) side by side */
  layout?: 'list' | 'grid'
  /** Extra controls next to the Add button */
  footer?: ReactNode
}) {
  const m = useMessages()
  const t = m.listEditor
  const rowKeys = useRowKeys(items.length)
  const full = max !== undefined && items.length >= max

  function move(index: number, direction: -1 | 1) {
    if (moveItem(items, index, direction) === items) return
    rowKeys.update(moveItem(rowKeys.keys, index, direction))
    onChange((list) => moveItem(list, index, direction))
  }

  function remove(index: number) {
    rowKeys.update(rowKeys.keys.filter((_, i) => i !== index))
    onChange((list) => list.filter((_, i) => i !== index))
  }

  return (
    <div className="flex flex-col gap-4">
      {items.length === 0 && empty && <div className="rounded-2xl border border-dashed border-border px-4 py-6 text-center text-sm text-muted">{empty}</div>}
      {items.length > 0 && (
        <ol className={cx(layout === 'grid' ? 'grid gap-4 sm:grid-cols-2 xl:grid-cols-3' : 'flex flex-col gap-4')}>
          {items.map((item, index) => {
            const label = itemLabel(item, index)
            return (
              <li key={rowKeys.keys[index]} aria-label={label} className="flex flex-col rounded-2xl border border-border bg-background p-4">
                <div className="mb-3 flex items-center gap-2">
                  <span className="min-w-0 flex-1 truncate text-sm font-semibold text-primary">{label}</span>
                  <MoveButtons
                    onMove={(d) => move(index, d)}
                    canUp={index > 0}
                    canDown={index < items.length - 1}
                    upLabel={fmt(t.moveUp, { item: label })}
                    downLabel={fmt(t.moveDown, { item: label })}
                  />
                  <button
                    type="button"
                    onClick={() => remove(index)}
                    aria-label={fmt(t.remove, { item: label })}
                    className="inline-flex h-8 w-8 items-center justify-center rounded-full text-muted transition-colors hover:bg-danger-soft hover:text-danger focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent pointer-coarse:h-10 pointer-coarse:w-10"
                  >
                    <Icon name="trash" className="h-4 w-4" />
                  </button>
                </div>
                {renderItem(item, (patch) => onChange((list) => list.map((it, i) => (i === index ? { ...it, ...patch } : it))), index)}
              </li>
            )
          })}
        </ol>
      )}
      {(newItem || footer || max !== undefined) && (
        <div className="flex flex-wrap items-center gap-2">
          {newItem && (
            <Button size="sm" variant="secondary" onClick={() => onChange((list) => (max !== undefined && list.length >= max ? list : [...list, newItem()]))} disabled={full}>
              <Icon name="plus" className="h-4 w-4" />
              {addLabel ?? m.common.add}
            </Button>
          )}
          {footer}
          {max !== undefined && <span className="text-xs text-muted">{fmt(t.count, { n: items.length, max })}</span>}
        </div>
      )}
    </div>
  )
}
