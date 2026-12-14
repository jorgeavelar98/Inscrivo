'use client'

import { useLinkStatus } from 'next/link'
import { cx } from './cx'

/**
 * A thin bar across the top of the screen while the enclosing `<Link>`'s navigation is pending, so
 * a tap answers at once. Render it inside a Link. Fixed, so it never shifts the link's layout.
 *
 * Use it where a route can't have a loading.tsx: a loading boundary streams the response early,
 * which turns the page's notFound() and redirect() into a 200 (bad for public, indexed pages).
 */
export function LinkPendingBar({ className = 'bg-primary' }: { className?: string }) {
  const { pending } = useLinkStatus()
  if (!pending) return null
  return <span aria-hidden className={cx('pointer-events-none fixed inset-x-0 top-0 z-50 h-0.5 animate-pulse', className)} />
}
