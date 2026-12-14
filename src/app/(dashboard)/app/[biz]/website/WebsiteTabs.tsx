'use client'

import { useMessages } from '@/lib/i18n/provider'
import { SectionTabs } from '@/components/dashboard/SectionTabs'

/** Sub-navigation of the Website section. Add a tab here when adding a page under /website. */
export function WebsiteTabs({ slug }: { slug: string }) {
  const m = useMessages()
  return (
    <SectionTabs
      base={`/${slug}/website`}
      label={m.website.title}
      tabs={[
        { path: '/home', label: m.website.tabHome },
        { path: '', label: m.website.tabBrand },
        { path: '/content', label: m.website.tabContent },
        { path: '/reviews', label: m.website.tabReviews },
        { path: '/gallery', label: m.website.tabGallery },
        { path: '/about', label: m.website.tabAbout },
      ]}
    />
  )
}
