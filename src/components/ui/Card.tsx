import type { ReactNode } from 'react'
import { cx } from './cx'

export const cardClasses = 'rounded-2xl border border-border bg-background shadow-sm shadow-primary/5'

/** The white, rounded panel used for tables, stats and forms. */
export function Card({ className, children }: { className?: string; children: ReactNode }) {
  return <div className={cx(cardClasses, className)}>{children}</div>
}
