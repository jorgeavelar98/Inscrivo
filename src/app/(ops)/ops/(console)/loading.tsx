/** Shown while an operator page's data loads, so tapping a nav link gives immediate feedback. */
export default function OperatorLoading() {
  return (
    <div role="status" aria-live="polite" className="animate-pulse">
      <span className="sr-only">Loading…</span>
      <div className="h-9 w-48 rounded-lg bg-border" />
      <div className="mt-3 h-4 w-72 max-w-full rounded bg-border/70" />
      <div className="mt-8 grid grid-cols-2 gap-3 lg:grid-cols-4">
        {[0, 1, 2, 3].map((i) => (
          <div key={i} className="h-28 rounded-2xl border border-border bg-background" />
        ))}
      </div>
      <div className="mt-6 h-72 rounded-2xl border border-border bg-background" />
    </div>
  )
}
