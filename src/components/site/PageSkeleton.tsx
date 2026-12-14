'use client'

import { useMessagesOrDefault } from '@/lib/i18n/provider'

/**
 * A tenant page loading, inside the site's header and footer: SiteShell shows it while a tapped
 * link's page loads. Tenant tokens only.
 */
export function SitePageSkeleton() {
  const m = useMessagesOrDefault()
  return (
    <div role="status" aria-live="polite" className="mx-auto w-full max-w-5xl animate-pulse px-4 py-12 sm:px-6">
      <span className="sr-only">{m.common.loading}</span>
      <div className="h-10 w-56 max-w-full rounded-site bg-site-surface" />
      <div className="mt-4 h-4 w-80 max-w-full rounded-site bg-site-surface" />
      <div className="mt-10 grid gap-4 sm:grid-cols-2">
        {[0, 1, 2, 3].map((i) => (
          <div key={i} className="h-32 rounded-xl bg-site-surface" />
        ))}
      </div>
    </div>
  )
}
