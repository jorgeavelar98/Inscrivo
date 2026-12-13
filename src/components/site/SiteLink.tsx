'use client'

import Link from 'next/link'
import { createContext, useContext, type ComponentProps } from 'react'

/**
 * Set by the dashboard's live preview to the page it shows. Inside it, site links are plain
 * anchors (no prefetching of paths that only exist on the tenant host) and the preview handles
 * the clicks.
 */
export const SitePreviewContext = createContext<{ path: string } | null>(null)

export function useSitePreview(): { path: string } | null {
  return useContext(SitePreviewContext)
}

/** A link between pages of a tenant site. */
export function SiteLink(props: ComponentProps<'a'> & { href: string }) {
  const preview = useSitePreview()
  return preview ? <a {...props} /> : <Link {...props} />
}
