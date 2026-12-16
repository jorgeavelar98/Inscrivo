'use client'

import { useState } from 'react'
import { useRouter } from 'next/navigation'
import type { ActionResult } from '@/lib/actions'
import { refusalRecovery, type RefusalRecovery } from '@/lib/booking/manage'
import { useMessages } from '@/lib/i18n/provider'

/**
 * Runs a customer's change to their own booking (cancel, move: the manage link or /account), the
 * site's counterpart of the dashboard's useActionRunner. `busy` while it runs (and after success,
 * while the caller navigates away); `error` is the refusal in the customer's words (show it with
 * SiteAlert). A refusal is recovered by one rule (refusalRecovery): a booking that moved on since
 * the page was read is read again, so the next try carries its new version; `onRefused` lets the
 * page do its own part (load the times again).
 *
 *   const change = useBookingChange()
 *   const res = await change.run(() => cancelMyBooking({ ... }))
 *   if (res.ok) navigate(...)
 */
export function useBookingChange() {
  const m = useMessages()
  const router = useRouter()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  async function run<T>(action: () => Promise<ActionResult<T>>, opts: { onRefused?: (recovery: RefusalRecovery | null) => void } = {}): Promise<ActionResult<T>> {
    setBusy(true)
    setError(null)
    let res: ActionResult<T>
    try {
      res = await action()
    } catch {
      // The request never came back (offline, a deploy): nothing is known to have changed
      res = { ok: false, error: 'unknown' }
    }
    if (res.ok) return res
    setBusy(false)
    setError(m.errors[res.error] ?? m.errors.unknown)
    const recovery = refusalRecovery(res.error)
    if (recovery === 'refresh') router.refresh()
    opts.onRefused?.(recovery)
    return res
  }

  return { run, busy, error, clearError: () => setError(null) }
}
