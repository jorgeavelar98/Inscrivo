'use client'

import { useTranslation } from '@/lib/i18n/provider'
import { formatMoney } from '@/lib/money'
import { formatDateTime } from '@/lib/time'
import { HISTORY_FILTERS, historyLabel, type HistoryEntry, type HistoryFilter } from '@/lib/payments/history'
import { Badge } from '@/components/ui/Badge'
import { Card } from '@/components/ui/Card'
import { EmptyState } from '@/components/ui/EmptyState'
import { Tabs } from '@/components/ui/Tabs'
import { PendingContent } from '@/components/ui/navigation'
import { ListSkeleton } from '@/components/ui/PageSkeleton'
import { useSearchState } from '@/components/ui/useSearchState'

/** Card deposits and refunds, newest first, with a filter. */
export function HistoryView({ filter, entries, timezone, livemode }: { filter: HistoryFilter; entries: HistoryEntry[]; timezone: string; livemode: boolean }) {
  const { m, locale } = useTranslation()
  const p = m.payments.history
  const { state, hrefFor } = useSearchState({ filter })

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <Tabs
          variant="chips"
          label={m.payments.tabHistory}
          value={state.filter as HistoryFilter}
          hrefFor={(f) => hrefFor({ filter: f === 'all' ? '' : f })}
          items={HISTORY_FILTERS.map((f) => ({ value: f, label: p.filters[f] }))}
        />
        {!livemode && <Badge tone="warning">{p.testMode}</Badge>}
      </div>
      <PendingContent fallback={<ListSkeleton />}>
        {entries.length === 0 ? (
          <EmptyState icon="card" title={p.emptyTitle} description={p.emptyBody} />
        ) : (
          <Card className="divide-y divide-border p-0">
            {entries.map((e) => {
              const label = historyLabel(e)
              const refund = e.kind === 'refund'
              return (
                <div key={e.id} className="flex items-start gap-4 px-4 py-3">
                  <span className="min-w-0 flex-1">
                    <span className="flex flex-wrap items-baseline gap-x-2">
                      <span className="min-w-0 break-words font-semibold text-primary">{e.booking?.customerName || '—'}</span>
                      {e.booking && <span className="font-mono text-xs tracking-wider text-muted">{e.booking.reference}</span>}
                    </span>
                    <span className="block break-words text-sm text-muted">
                      {formatDateTime(e.createdAt, timezone, locale)}
                      {refund && e.actor && ` · ${p.by[e.actor as keyof typeof p.by] ?? e.actor}`}
                      {e.unappliedReason && ` · ${p.returnedHint}`}
                      {e.note && ` · “${e.note}”`}
                    </span>
                    <span className="mt-1.5 flex flex-wrap items-center gap-x-2 gap-y-1">
                      <Badge tone={label.tone}>{p.labels[label.key]}</Badge>
                      {e.feeCents > 0 && (
                        <span className="text-xs text-muted">
                          {p.fee.replace('{amount}', formatMoney(e.feeCents, locale))}
                          {e.feeReturnedCents > 0 && ` · ${p.feeReturned.replace('{amount}', formatMoney(e.feeReturnedCents, locale))}`}
                        </span>
                      )}
                    </span>
                  </span>
                  <span className={`shrink-0 text-right text-sm font-semibold ${refund ? 'text-muted' : 'text-primary'}`}>
                    {refund ? '−' : ''}{formatMoney(e.amountCents, locale)}
                  </span>
                </div>
              )
            })}
          </Card>
        )}
      </PendingContent>
    </div>
  )
}
