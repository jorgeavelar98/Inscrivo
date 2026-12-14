import { cx } from './cx'

/** A spinning ring. An empty `label` makes it decorative (e.g. inside a busy button). */
export function Spinner({ className, label = 'Loading' }: { className?: string; label?: string }) {
  const a11y = label ? { role: 'status', 'aria-label': label } : { 'aria-hidden': true }
  return (
    <svg viewBox="0 0 24 24" className={cx('h-5 w-5 animate-spin', className)} {...a11y}>
      <circle cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="3" fill="none" className="opacity-20" />
      <path d="M22 12a10 10 0 0 0-10-10" stroke="currentColor" strokeWidth="3" fill="none" strokeLinecap="round" />
    </svg>
  )
}
