'use client'

import { usePathname } from 'next/navigation'
import { pendingSearchState, searchHref } from '@/lib/navigation'
import { useNavigation } from './navigation'

/**
 * State kept in the query string (a tab, a filter, a date), switched by navigating so the server
 * loads the matching data. `current` is what the server resolved for this render; `state` already
 * shows a tapped value while its page loads, so controls answer at once. Use inside a
 * NavigationScope with the data in a PendingContent.
 *
 *   const { state, set, hrefFor } = useSearchState({ tab: props.tab, filter: props.filter })
 *   <Tabs value={state.filter} hrefFor={(f) => hrefFor({ filter: f })} ... />
 *   <IconButton onClick={() => set({ date: addDays(state.date, 1) })} ... />
 *
 * `keep` lists the keys a state's URL carries, when some only apply to some views (a date only on
 * the day view): the rest are left out, so the server falls back to its defaults (today).
 */
export function useSearchState<T extends Record<string, string>>(current: T, keep?: (next: T) => readonly (keyof T)[]) {
  const { navigate, pending, target } = useNavigation()
  const pathname = usePathname()
  const state = pendingSearchState(current, target, pathname)
  /** This page's URL with some values changed; an empty value drops the key */
  const hrefFor = (patch: Partial<Record<keyof T, string>>) => searchHref(pathname, state, patch, keep)
  const set = (patch: Partial<Record<keyof T, string>>) => navigate(hrefFor(patch))
  return { state, set, hrefFor, pending }
}
