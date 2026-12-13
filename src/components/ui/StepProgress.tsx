import { cx } from './cx'

/** A thin segmented progress bar with the current step's name, for multi-step flows. */
export function StepProgress({ steps, current, className, tone = 'platform' }: {
  steps: string[]
  current: number
  className?: string
  /** 'site' uses the tenant's brand color */
  tone?: 'platform' | 'site'
}) {
  return (
    <div className={className}>
      <div className="flex gap-1.5" aria-hidden="true">
        {steps.map((step, i) => (
          <span
            key={step}
            className={cx(
              'h-1.5 flex-1 rounded-full transition-colors',
              i <= current ? (tone === 'site' ? 'bg-brand' : 'bg-accent') : tone === 'site' ? 'bg-site-border' : 'bg-border',
            )}
          />
        ))}
      </div>
      <p className={cx('mt-2 text-xs font-semibold uppercase tracking-wider', tone === 'site' ? 'text-site-muted' : 'text-muted')}>
        {current + 1} / {steps.length} · {steps[current]}
      </p>
    </div>
  )
}
