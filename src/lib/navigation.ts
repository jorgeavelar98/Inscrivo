import { visiblePath } from './routing'

/**
 * Pure helpers behind the client navigation kit (src/components/ui/navigation.tsx): which links it
 * handles, and how a pending link's query becomes a view's state before the page arrives.
 */

/** A link inside this site: a path from the root, not another host or protocol-relative URL. */
export function isAppHref(href: string): boolean {
  return href.startsWith('/') && !href.startsWith('//') && !href.startsWith('/\\')
}

/** The visible path of a link, without query or hash: '/orders?tab=prep' -> '/orders'. */
export function hrefPath(href: string): string {
  return visiblePath(href.split(/[?#]/)[0] || '/')
}

function hrefQuery(href: string): URLSearchParams {
  const query = href.split('#')[0].split('?')[1]
  return new URLSearchParams(query ?? '')
}

/**
 * A view's query-string state while a link is pending: the values the server resolved, overridden
 * by the pending link's query when it leads to the same page. Only keys of `current` are read.
 */
export function pendingSearchState<T extends Record<string, string>>(current: T, target: string | null, pathname: string): T {
  if (!target || !isAppHref(target) || hrefPath(target) !== visiblePath(pathname)) return current
  const query = hrefQuery(target)
  const next: Record<string, string> = { ...current }
  for (const key of Object.keys(current)) {
    const value = query.get(key)
    if (value !== null) next[key] = value
  }
  return next as T
}

/**
 * `pathname?…` with `state` changed by `patch`. Empty values are left out of the URL, and so is
 * any key `keep` doesn't list for the new state: a value the view won't use (a list's date) would
 * otherwise stick in bookmarks and resurface later as a stale default.
 */
export function searchHref<T extends Record<string, string>>(
  pathname: string,
  state: T,
  patch: Partial<Record<keyof T, string>>,
  keep?: (next: T) => readonly (keyof T)[],
): string {
  const next = { ...state, ...patch } as T
  const kept = keep ? new Set<keyof T>(keep(next)) : null
  const params = new URLSearchParams()
  for (const [key, value] of Object.entries(next)) {
    if (value && (!kept || kept.has(key))) params.set(key, value)
  }
  const query = params.toString()
  return query ? `${pathname}?${query}` : pathname
}
