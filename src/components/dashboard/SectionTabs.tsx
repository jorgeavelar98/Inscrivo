'use client'

import { usePathname } from 'next/navigation'
import { visiblePath } from '@/lib/routing'
import { Tabs } from '@/components/ui/Tabs'

export interface SectionTab {
  /** Path under `base`; '' is the section's index page */
  path: string
  label: string
}

/**
 * Link tabs for a dashboard section with sub-pages (Website, Catalog, Settings, ...). The active
 * tab is the one whose path is the longest prefix of the current URL.
 */
export function SectionTabs({ base, label, tabs, className = 'mb-8' }: { base: string; label: string; tabs: SectionTab[]; className?: string }) {
  const path = visiblePath(usePathname())
  const current =
    tabs
      .filter((t) => path === `${base}${t.path}` || path.startsWith(`${base}${t.path}/`) || (t.path === '' && path.startsWith(base)))
      .sort((a, b) => b.path.length - a.path.length)[0]?.path ?? ''
  return <Tabs label={label} items={tabs.map((t) => ({ value: t.path, label: t.label }))} value={current} hrefFor={(v) => `${base}${v}`} className={className} />
}
