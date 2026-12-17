import type { GatedTab } from '@/components/dashboard/section-tabs'

export interface WebsiteTab extends GatedTab {
  /** Whether the live phone preview sits beside the editor (it shows the public site, so it only fits pages that edit it) */
  preview: boolean
}

/**
 * The Website section's tabs, in one list: the tab bar, the live preview and the pages' own gates
 * all read it. A new page under /website is a new entry here (plus its page). `path` '' is the
 * Branding page.
 */
export const WEBSITE_TABS: readonly WebsiteTab[] = [
  { path: '/home', label: (m) => m.website.tabHome, feature: 'website', preview: true },
  { path: '', label: (m) => m.website.tabBrand, feature: 'website', preview: true },
  { path: '/content', label: (m) => m.website.tabContent, feature: 'website', preview: true },
  { path: '/reviews', label: (m) => m.website.tabReviews, feature: 'website', preview: true },
  { path: '/gallery', label: (m) => m.website.tabGallery, feature: 'website', preview: true },
  { path: '/about', label: (m) => m.website.tabAbout, feature: 'website', preview: true },
  // Domains shows Vercel and DNS status, not the live site, so there's nothing to preview. It is
  // open to every plan (the address and its rename); bringing a domain is `customDomain` inside it.
  { path: '/domains', label: (m) => m.website.tabDomains, feature: 'domains', preview: false },
]
