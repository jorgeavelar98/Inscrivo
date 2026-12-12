import { cx } from './cx'

/**
 * The "Inscrivo." wordmark with its gold dot. `tone="dark"` is for light backgrounds,
 * `tone="light"` for the dark primary ones. Size it with a text-* class.
 */
export function Wordmark({ tone = 'dark', className }: { tone?: 'dark' | 'light'; className?: string }) {
  return (
    <span className={cx('font-extrabold tracking-tight', tone === 'light' ? 'text-white' : 'text-primary', 'text-xl', className)}>
      Inscrivo<span className="text-accent">.</span>
    </span>
  )
}
