'use client'

import Link from 'next/link'
import { createContext, useContext, type ComponentProps } from 'react'
import { LinkPendingBar } from '@/components/ui/LinkPendingBar'

/**
 * Set by the dashboard's live preview to the page it shows. Inside it, site links are plain
 * anchors (no prefetching of paths that only exist on the tenant host) and the preview handles
 * the clicks.
 */
export const SitePreviewContext = createContext<{ path: string } | null>(null)

export function useSitePreview(): { path: string } | null {
  return useContext(SitePreviewContext)
}

/**
 * A link between pages of a tenant site. While the next page loads, a bar in the brand color
 * answers the tap (tenant pages have no loading.tsx, so their 404s and redirects keep real status
 * codes).
 */
export function SiteLink({ children, ...props }: ComponentProps<'a'> & { href: string }) {
  const preview = useSitePreview()
  if (preview) return <a {...props}>{children}</a>
  return (
    <Link {...props}>
      {children}
      <LinkPendingBar className="bg-brand" />
    </Link>
  )
}
