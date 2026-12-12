import type { ReactNode } from 'react'
import { cx } from './cx'
import { toneBadgeClasses, type Tone } from './tones'

/** Classes for a badge-shaped element, for when it has to be a link or a select rather than a span. */
export function badgeClasses(tone: Tone = 'neutral'): string {
  return cx(
    'inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-xs font-semibold whitespace-nowrap ring-1 ring-inset',
    toneBadgeClasses[tone],
  )
}

/** A small status pill: <Badge tone="success">Paid</Badge>. */
export function Badge({
  tone = 'neutral',
  className,
  children,
}: {
  tone?: Tone
  className?: string
  children: ReactNode
}) {
  return <span className={cx(badgeClasses(tone), className)}>{children}</span>
}
