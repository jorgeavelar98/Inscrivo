/**
 * A tabbed dashboard section's tabs as data (Website, Settings, and the next one): each names the
 * gated feature it belongs to (src/lib/features.ts), so its tab, its page and its actions all ask
 * the same question. Pure, so the rules are tested. The section's layout (a server component)
 * asks `allowedFeatures` (auth/access.ts), turns the list into plain links with `tabLinks`, and
 * hands those to `SectionTabs`: labels are functions, which can't cross to a client component.
 *
 * A new page in a section is one entry in its list plus its page.
 */
import type { Feature } from '@/lib/features'
import type { Messages } from '@/lib/i18n/messages'
import type { SectionTab } from './SectionTabs'

export interface GatedTab {
  /** Path under the section's base; '' is the section's own page */
  path: string
  /** The tab's label, from the platform copy */
  label: (m: Messages) => string
  /** The gated feature the tab belongs to; omitted for a tab every member of the section sees */
  feature?: Feature
}

/** The features a section's tabs ask about, once each: what its layout checks to decide which tabs to show. */
export function tabFeatures(tabs: readonly GatedTab[]): Feature[] {
  return [...new Set(tabs.flatMap((t) => (t.feature ? [t.feature] : [])))]
}

/** The tabs a member may open: those with no feature, or whose feature is in `allowed`. */
export function visibleTabs<T extends GatedTab>(tabs: readonly T[], allowed: readonly Feature[]): T[] {
  return tabs.filter((t) => !t.feature || allowed.includes(t.feature))
}

/** The first tab the member may open, for a section whose own page only redirects; undefined when none. */
export function firstAllowedTab<T extends GatedTab>(tabs: readonly T[], allowed: readonly Feature[]): T | undefined {
  return visibleTabs(tabs, allowed)[0]
}

/** The links `SectionTabs` draws: the tabs the member may open, labeled in their language. */
export function tabLinks(tabs: readonly GatedTab[], allowed: readonly Feature[], m: Messages): SectionTab[] {
  return visibleTabs(tabs, allowed).map((t) => ({ path: t.path, label: t.label(m) }))
}
