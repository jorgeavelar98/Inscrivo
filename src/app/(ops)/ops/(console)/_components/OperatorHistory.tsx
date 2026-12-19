import { Card } from '@/components/ui/Card'
import { OPERATOR_TIME_ZONE } from '@/lib/format'
import { describeEntry, type HistoryEntry } from '@/lib/platform/history'

const when = new Intl.DateTimeFormat('en-US', { timeZone: OPERATOR_TIME_ZONE, month: 'short', day: 'numeric', year: 'numeric', hour: 'numeric', minute: '2-digit' })

/**
 * The operator log as a list (src/lib/platform/history.ts words each entry): who, what changed
 * from what to what, and when, in the operators' time zone. Server-rendered: it is read again with
 * the page after every change.
 */
export function OperatorHistory({ entries, title = 'History', empty = 'No changes yet.' }: { entries: HistoryEntry[]; title?: string; empty?: string }) {
  return (
    <section aria-labelledby="history-heading" className="mt-8">
      <h2 id="history-heading" className="mb-3 font-bold text-primary">{title}</h2>
      <Card className="overflow-hidden">
        {entries.length === 0 ? (
          <p className="px-4 py-6 text-sm text-muted sm:px-6">{empty}</p>
        ) : (
          <ol className="divide-y divide-border" data-testid="operator-history">
            {entries.map((entry) => {
              const line = describeEntry(entry)
              return (
                <li key={entry.id} className="min-w-0 px-4 py-3 sm:px-6">
                  <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-0.5">
                    <span className="font-semibold text-primary">{line.title}</span>
                    <time dateTime={entry.at} className="text-xs text-muted">{when.format(new Date(entry.at))}</time>
                  </div>
                  {line.note && <p className="break-words text-sm text-foreground">{line.note}</p>}
                  {line.changes.length > 0 && (
                    <ul className="mt-0.5 space-y-0.5 text-sm">
                      {line.changes.map((c) => (
                        <li key={c.label} className="break-words">
                          <span className="text-muted">{c.label}:</span> {c.from} <span aria-hidden>→</span>
                          <span className="sr-only"> to </span> <strong className="font-semibold">{c.to}</strong>
                        </li>
                      ))}
                    </ul>
                  )}
                  <p className="break-all text-xs text-muted">{entry.actor ?? 'System'}</p>
                </li>
              )
            })}
          </ol>
        )}
      </Card>
    </section>
  )
}
