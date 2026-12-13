'use client'

import { useTransition } from 'react'
import { useRouter } from 'next/navigation'
import type { ActionResult } from '@/lib/actions'
import { useMessages } from '@/lib/i18n/provider'
import { useToast } from '@/components/ui/Toast'

/**
 * Runs a server action from a dashboard screen: toasts the success message or the translated
 * error, refreshes the server data, and hands the result's data to `onSuccess`. `onDone` runs
 * either way (e.g. to close a dialog).
 *
 *   const { run, pending } = useActionRunner()
 *   run(() => removeMember({ businessId, userId }), { success: t.removed })
 */
export function useActionRunner() {
  const m = useMessages()
  const toast = useToast()
  const router = useRouter()
  const [pending, start] = useTransition()

  function run<T>(action: () => Promise<ActionResult<T>>, options: { success?: string; onSuccess?: (data: T) => void; onDone?: () => void } = {}) {
    start(async () => {
      const result = await action()
      if (result.ok) {
        if (options.success) toast(options.success)
        options.onSuccess?.(result.data)
      } else {
        toast(m.errors[result.error], 'danger')
      }
      options.onDone?.()
      router.refresh()
    })
  }

  return { run, pending }
}
