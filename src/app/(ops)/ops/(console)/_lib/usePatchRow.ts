import { useOptimistic, useState, useTransition } from 'react'
import { useRouter } from 'next/navigation'
import { patchJson } from './api'

/** What usePatchRow returns, for typing the state a table's cells receive. */
export type PatchRowState<Row, Patch> = { shown: Row; save: (patch: Patch) => void; saveFailed: boolean }

/**
 * Inline editing for one table row: `save(patch)` shows the edit at once, sends it to `url`, then
 * refreshes the page's server data. The server's row stays the source of truth: when the refresh
 * lands it replaces the optimistic one, and if the save fails the old value comes back and
 * `saveFailed` is set until the next save.
 *
 *   const { shown, save, saveFailed } = usePatchRow(lead, { url: '/api/operator/leads', key: { place_id: lead.place_id } })
 *
 * `key` identifies the row in the request body. Render from `shown`, not from the prop.
 */
export function usePatchRow<Row extends object, Patch extends Partial<Row>>(
  row: Row,
  { url, key }: { url: string; key: Record<string, unknown> },
): PatchRowState<Row, Patch> {
  const router = useRouter()
  const [, startTransition] = useTransition()
  const [saveFailed, setSaveFailed] = useState(false)
  const [shown, applyPatch] = useOptimistic(row, (current: Row, patch: Patch) => ({ ...current, ...patch }))

  function save(patch: Patch) {
    setSaveFailed(false)
    startTransition(async () => {
      applyPatch(patch)
      try {
        await patchJson(url, { ...key, ...patch })
        // Updates after an await need their own startTransition to stay part of this action,
        // so the edited value stays on screen until the refreshed row arrives
        startTransition(() => router.refresh())
      } catch {
        setSaveFailed(true)
      }
    })
  }

  return { shown, save, saveFailed }
}
