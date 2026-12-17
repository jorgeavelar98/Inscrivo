/**
 * The tab whose path is the longest prefix of `path` (pure, tested): `/x/website/domains/abc`
 * belongs to Domains, `/x/website` to the index tab ('' is the section's own page), and a path
 * outside the section to none. SectionTabs and anything else that depends on the open tab
 * (the Website live preview) ask this one question, so they can't disagree.
 */
export function activeTab<T extends { path: string }>(path: string, base: string, tabs: readonly T[]): T | undefined {
  return tabs
    .filter((t) => path === `${base}${t.path}` || path.startsWith(`${base}${t.path}/`) || (t.path === '' && path.startsWith(base)))
    .sort((a, b) => b.path.length - a.path.length)[0]
}
