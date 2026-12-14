'use client'

import type { ReactNode } from 'react'
import { useMessagesOrDefault } from '@/lib/i18n/provider'

/** The pulsing frame shared by the skeletons; announces "Loading…" to screen readers. */
function Skeleton({ className, children }: { className?: string; children: ReactNode }) {
  const m = useMessagesOrDefault()
  return (
    <div role="status" aria-live="polite" className={className ? `animate-pulse ${className}` : 'animate-pulse'}>
      <span className="sr-only">{m.common.loading}</span>
      {children}
    </div>
  )
}

/**
 * A whole page loading: title, description and content blocks. The app shell shows it while a
 * page opens; loading.tsx files can render it too.
 */
export function PageSkeleton() {
  return (
    <Skeleton>
      <div className="h-9 w-48 rounded-lg bg-border" />
      <div className="mt-3 h-4 w-72 max-w-full rounded bg-border/70" />
      <ListSkeleton className="mt-8" />
    </Skeleton>
  )
}

/**
 * Content loading under a header or tabs that stay in place: a list's rows, a tab's panel. Put it
 * in a PendingContent (src/components/ui/navigation.tsx).
 */
export function ListSkeleton({ rows = 3, className }: { rows?: number; className?: string }) {
  return (
    <Skeleton className={className ? `space-y-3 ${className}` : 'space-y-3'}>
      {Array.from({ length: rows }, (_, i) => (
        <div key={i} className="h-20 rounded-2xl border border-border bg-background" />
      ))}
    </Skeleton>
  )
}
