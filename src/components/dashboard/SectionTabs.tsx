'use client'

import type { ReactNode } from 'react'
import { Tabs } from '@/components/ui/Tabs'
import { PendingContent, useCurrentPath } from '@/components/ui/navigation'
import { ListSkeleton } from '@/components/ui/PageSkeleton'

export interface SectionTab {
  /** Path under `base`; '' is the section's index page */
  path: string
  label: string
}

/**
 * Link tabs for a dashboard section with sub-pages (Website, Catalog, Settings, ...). The active
 * tab is the one whose path is the longest prefix of the current URL, or of the page being opened.
 * Wrap the tabs and the section's content in a NavigationScope, with the content in a
 * SectionContent, so a tapped tab switches at once and only the content shows loading.
 */
export function SectionTabs({ base, label, tabs, className = 'mb-8' }: { base: string; label: string; tabs: SectionTab[]; className?: string }) {
  const path = useCurrentPath()
  const current =
    tabs
      .filter((t) => path === `${base}${t.path}` || path.startsWith(`${base}${t.path}/`) || (t.path === '' && path.startsWith(base)))
      .sort((a, b) => b.path.length - a.path.length)[0]?.path ?? ''
  return <Tabs label={label} items={tabs.map((t) => ({ value: t.path, label: t.label }))} value={current} hrefFor={(v) => `${base}${v}`} className={className} />
}

/** A tabbed section's content: a list skeleton in its place while a tapped tab loads. */
export function SectionContent({ children }: { children: ReactNode }) {
  return <PendingContent fallback={<ListSkeleton />}>{children}</PendingContent>
}
