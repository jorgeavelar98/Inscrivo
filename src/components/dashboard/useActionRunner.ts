'use client'

import { useState, useTransition } from 'react'
import { useRouter } from 'next/navigation'
import type { ActionResult } from '@/lib/actions'
import { useMessages } from '@/lib/i18n/provider'
import { useToast } from '@/components/ui/Toast'

/**
 * Runs a server action from a dashboard screen: toasts the success message (or the one picked from
 * the result, for a message that depends on what happened) or the translated error, refreshes the server data, and hands the result's data to `onSuccess`. `onDone` runs
 * either way (e.g. to close a dialog). `key` names the control that started it: `running` is that
 * key while the action runs, so that button shows a spinner and the others only disable.
 *
 *   const { run, pending, running } = useActionRunner()
 *   run(() => removeMember({ businessId, userId }), { success: t.removed, key: 'remove' })
 *   <Button loading={running === 'remove'} disabled={pending}>…</Button>
 */
export function useActionRunner() {
  const m = useMessages()
  const toast = useToast()
  const router = useRouter()
  const [pending, start] = useTransition()
  const [key, setKey] = useState<string | null>(null)

  function run<T>(action: () => Promise<ActionResult<T>>, options: { success?: string | ((data: T) => string); onSuccess?: (data: T) => void; onDone?: () => void; key?: string } = {}) {
    setKey(options.key ?? null)
    start(async () => {
      const result = await action()
      if (result.ok) {
        const success = typeof options.success === 'function' ? options.success(result.data) : options.success
        if (success) toast(success)
        options.onSuccess?.(result.data)
      } else {
        toast(m.errors[result.error], 'danger')
      }
      options.onDone?.()
      router.refresh()
    })
  }

  return { run, pending, running: pending ? key : null }
}
