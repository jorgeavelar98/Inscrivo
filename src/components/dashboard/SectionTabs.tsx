'use client'

import type { ReactNode } from 'react'
import { Tabs } from '@/components/ui/Tabs'
import { PendingContent, useCurrentPath } from '@/components/ui/navigation'
import { ListSkeleton } from '@/components/ui/PageSkeleton'
import { activeTab } from './active-tab'

export interface SectionTab {
  /** Path under `base`; '' is the section's index page */
  path: string
  label: string
}

/**
 * The tab whose path is the longest prefix of the current URL, or of the page being opened (so a
 * tapped tab counts at once). Works on any list of `{ path }`, so a section can keep extra facts on
 * its tabs (does it show the live preview?) and ask the same question the tab bar does.
 */
export function useActiveTab<T extends { path: string }>(base: string, tabs: readonly T[]): T | undefined {
  return activeTab(useCurrentPath(), base, tabs)
}

/**
 * Link tabs for a dashboard section with sub-pages (Website, Catalog, Settings, ...). The active
 * tab is the one whose path is the longest prefix of the current URL, or of the page being opened.
 * Wrap the tabs and the section's content in a NavigationScope, with the content in a
 * SectionContent, so a tapped tab switches at once and only the content shows loading.
 */
export function SectionTabs({ base, label, tabs, className = 'mb-8' }: { base: string; label: string; tabs: SectionTab[]; className?: string }) {
  const current = useActiveTab(base, tabs)?.path ?? ''
  return <Tabs label={label} items={tabs.map((t) => ({ value: t.path, label: t.label }))} value={current} hrefFor={(v) => `${base}${v}`} className={className} />
}

/** A tabbed section's content: a list skeleton in its place while a tapped tab loads. */
export function SectionContent({ children }: { children: ReactNode }) {
  return <PendingContent fallback={<ListSkeleton />}>{children}</PendingContent>
}
