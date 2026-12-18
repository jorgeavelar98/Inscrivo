'use client'

import { useState, useTransition } from 'react'
import { useRouter } from 'next/navigation'
import { useToast } from '@/components/ui/Toast'
import { sendJson } from './api'

/**
 * Runs one operator action from a /ops screen: sends it, toasts the success message or what the
 * route said went wrong, refreshes the server data, and hands `running` back so the button that
 * started it shows a spinner while its siblings only disable.
 *
 *   const { run, pending, running } = useOperatorAction('/api/operator/billing', ERRORS)
 *   run({ slug, action: 'demo' }, { success: 'Back to demo', key: 'demo' })
 *   <Button loading={running === 'demo'} disabled={pending}>…</Button>
 *
 * The dashboard's own screens use `useActionRunner`, which is the same shape over a server action
 * returning `ActionResult`. The console talks to API routes instead, so it needs its own, but only
 * one: before this, each page hand-rolled the busy/toast/refresh loop again. `errors` translates
 * the codes a route answers with (`has_subscription`, `stripe_failed`) into what an operator reads,
 * the way clients translate `m.errors[code]`.
 */
export function useOperatorAction(url: string, errors: Record<string, string> = {}, method: 'POST' | 'PATCH' = 'POST') {
  const toast = useToast()
  const router = useRouter()
  const [pending, start] = useTransition()
  const [key, setKey] = useState<string | null>(null)

  function run(body: Record<string, unknown>, options: { success?: string; onDone?: () => void; key?: string } = {}) {
    setKey(options.key ?? null)
    start(async () => {
      try {
        await sendJson(method, url, body)
        if (options.success) toast(options.success)
        router.refresh()
      } catch (error) {
        const said = error instanceof Error ? error.message : ''
        // Nothing changed, so there is nothing to refresh: the operator sees why and tries again
        toast(errors[said] ?? (said || 'Something went wrong'), 'danger')
      } finally {
        options.onDone?.()
      }
    })
  }

  return { run, pending, running: pending ? key : null }
}
