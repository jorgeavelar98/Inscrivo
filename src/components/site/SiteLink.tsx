'use client'

import { createContext, useContext, type ComponentProps } from 'react'
import { NavLink } from '@/components/ui/navigation'

/**
 * Set by the dashboard's live preview to the page it shows. Inside it, site links are plain
 * anchors (no prefetching of paths that only exist on the tenant host) and the preview handles
 * the clicks.
 */
export const SitePreviewContext = createContext<{ path: string } | null>(null)

export function useSitePreview(): { path: string } | null {
  return useContext(SitePreviewContext)
}

/** A link between pages of a tenant site; opens through SiteShell's NavigationScope. */
export function SiteLink(props: ComponentProps<'a'> & { href: string }) {
  const preview = useSitePreview()
  return preview ? <a {...props} /> : <NavLink {...props} />
}
