'use client'

import Link from 'next/link'
import { usePathname, useRouter } from 'next/navigation'
import { createContext, useContext, useEffect, useMemo, useOptimistic, useState, useTransition, type ComponentProps, type MouseEvent, type ReactNode } from 'react'
import { hrefPath, isAppHref } from '@/lib/navigation'
import { visiblePath } from '@/lib/routing'
import { cx } from './cx'

/**
 * Instant feedback for navigation. A tap must answer at once even when the next page takes a
 * second to load: the tapped tab or nav item shows as current right away, and the content below
 * shows a skeleton until the page arrives.
 *
 *   <NavigationScope>                      // owns one area's pending navigation
 *     <Tabs hrefFor={...} />               // links inside use it (NavLink, useCurrentPath)
 *     <PendingContent fallback={<ListSkeleton />}>{children}</PendingContent>
 *   </NavigationScope>
 *
 * Scopes nest: links use the nearest one, so a section's tabs put only that section's content
 * into loading while the app shell's scope covers the whole page. Use NavLink instead of
 * next/link (ESLint enforces it), useNavigation().navigate() instead of router.push, and
 * useSearchState() for views whose state is in the query string.
 */

interface Navigation {
  /** Opens a page inside the nearest scope; `replace` swaps the history entry */
  navigate: (href: string, options?: { replace?: boolean }) => void
  /** A navigation started in this scope hasn't rendered yet */
  pending: boolean
  /** The href being opened while pending, else null */
  target: string | null
}

const NavigationContext = createContext<Navigation | null>(null)

export function NavigationScope({ children }: { children: ReactNode }) {
  const router = useRouter()
  const [pending, startTransition] = useTransition()
  // Set inside the transition, so it falls back to null by itself once the new page renders
  const [target, setTarget] = useOptimistic<string | null>(null)
  const value = useMemo<Navigation>(
    () => ({
      pending,
      target,
      navigate(href, options) {
        startTransition(() => {
          setTarget(href)
          if (options?.replace) router.replace(href)
          else router.push(href)
        })
      },
    }),
    [pending, target, router, setTarget],
  )
  return <NavigationContext.Provider value={value}>{children}</NavigationContext.Provider>
}

/** The nearest scope's navigation. Outside any scope it still navigates, without pending state. */
export function useNavigation(): Navigation {
  const scope = useContext(NavigationContext)
  const router = useRouter()
  return useMemo<Navigation>(
    () =>
      scope ?? {
        pending: false,
        target: null,
        navigate: (href, options) => (options?.replace ? router.replace(href) : router.push(href)),
      },
    [scope, router],
  )
}

/**
 * The visible path to highlight nav by: the page being opened while a navigation is pending, so
 * the tapped item shows as current at once; otherwise the current page.
 */
export function useCurrentPath(): string {
  const { target } = useNavigation()
  const pathname = usePathname()
  return target && isAppHref(target) ? hrefPath(target) : visiblePath(pathname)
}

/**
 * next/link that opens pages through the nearest NavigationScope. Same props, but `href` is a
 * string. New-tab clicks (modifier keys, middle button, target) and other sites behave as plain links.
 */
export function NavLink({ href, onClick, replace, target, ...props }: Omit<ComponentProps<typeof Link>, 'href'> & { href: string }) {
  const { navigate } = useNavigation()
  function handleClick(e: MouseEvent<HTMLAnchorElement>) {
    onClick?.(e)
    if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return
    if ((target && target !== '_self') || !isAppHref(href)) return
    e.preventDefault()
    navigate(href, { replace })
  }
  return <Link href={href} replace={replace} target={target} onClick={handleClick} {...props} />
}

/** True once `on` has stayed true for `delay` ms, so quick navigations don't flash a skeleton. */
function useDelayed(on: boolean, delay: number): boolean {
  const [shown, setShown] = useState(false)
  useEffect(() => {
    if (!on) return
    const timer = setTimeout(() => setShown(true), delay)
    return () => {
      clearTimeout(timer)
      setShown(false)
    }
  }, [on, delay])
  return on && shown
}

/**
 * Shows `fallback` in place of `children` while the nearest scope is navigating. The children stay
 * mounted (hidden) underneath, so nothing reloads if the navigation is quick or cancelled.
 */
export function PendingContent({ fallback, children, delay = 150 }: { fallback: ReactNode; children: ReactNode; delay?: number }) {
  const { pending } = useNavigation()
  const loading = useDelayed(pending, delay)
  return (
    <>
      {loading && fallback}
      <div className={cx(loading ? 'hidden' : 'contents')}>{children}</div>
    </>
  )
}
