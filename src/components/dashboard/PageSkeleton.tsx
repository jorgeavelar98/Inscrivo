'use client'

import { useMessages } from '@/lib/i18n/provider'

/**
 * Shown by the dashboard's loading.tsx files while a page's data loads, so a tap on a nav link or
 * tab answers at once instead of waiting for the server. `withHeader` draws a page title too; leave
 * it off under layouts that already draw their own header and tabs (Settings, Website).
 */
export function PageSkeleton({ withHeader = true }: { withHeader?: boolean }) {
  const m = useMessages()
  return (
    <div role="status" aria-live="polite" className="animate-pulse">
      <span className="sr-only">{m.common.loading}</span>
      {withHeader && (
        <>
          <div className="h-9 w-48 rounded-lg bg-border" />
          <div className="mt-3 h-4 w-72 max-w-full rounded bg-border/70" />
        </>
      )}
      <div className={withHeader ? 'mt-8 space-y-3' : 'mt-2 space-y-3'}>
        {[0, 1, 2].map((i) => (
          <div key={i} className="h-20 rounded-2xl border border-border bg-background" />
        ))}
      </div>
    </div>
  )
}
