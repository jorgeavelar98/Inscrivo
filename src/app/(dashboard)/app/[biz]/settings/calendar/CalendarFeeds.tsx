'use client'

import { useState } from 'react'
import { createFeed, turnOffFeed } from '@/lib/calendar/actions'
import type { FeedSummary } from '@/lib/calendar/data'
import { useTranslation } from '@/lib/i18n/provider'
import { fmt } from '@/lib/i18n/locale'
import { Card } from '@/components/ui/Card'
import { Badge } from '@/components/ui/Badge'
import { Button } from '@/components/ui/Button'
import { Alert } from '@/components/ui/Alert'
import CopyButton from '@/components/ui/CopyButton'
import { ConfirmDialog } from '@/components/ui/ConfirmDialog'
import { Modal } from '@/components/ui/Modal'
import { useActionRunner } from '@/components/dashboard/useActionRunner'

interface Scope {
  key: string
  staffId: string | null
  title: string
  hint: string
  feed: FeedSummary | undefined
  /** A staff feed kept only so it isn't stranded: no new link, only Turn off (see the page) */
  retired: boolean
}

/** Settings → Calendar: a feed for the business and one per staff member, each made, renewed or turned off here. */
export function CalendarFeeds({
  businessId,
  feeds,
  staff,
  staffFeedsAllowed,
}: {
  businessId: string
  feeds: FeedSummary[]
  /** Staff already filtered to those with a live feed, when staffFeedsAllowed is false (see the page) */
  staff: { id: string; name: string }[]
  staffFeedsAllowed: boolean
}) {
  const { m, locale } = useTranslation()
  const t = m.calendarSettings
  const { run, pending, running } = useActionRunner()
  const [renewing, setRenewing] = useState<Scope | null>(null)
  const [stopping, setStopping] = useState<Scope | null>(null)
  const [url, setUrl] = useState<string | null>(null)

  const scopes: Scope[] = [
    { key: 'business', staffId: null, title: t.business, hint: t.businessHint, feed: feeds.find((f) => !f.staffId), retired: false },
    ...staff.map((s) => ({ key: s.id, staffId: s.id, title: s.name, hint: fmt(t.staffHint, { name: s.name }), feed: feeds.find((f) => f.staffId === s.id), retired: !staffFeedsAllowed })),
  ]
  const when = (iso: string) => new Intl.DateTimeFormat(locale, { dateStyle: 'medium', timeStyle: 'short' }).format(new Date(iso))

  function create(scope: Scope) {
    setRenewing(null)
    run(() => createFeed({ businessId, staffId: scope.staffId }), { key: `create:${scope.key}`, success: t.created, onSuccess: (d) => setUrl(d.url) })
  }

  return (
    <div className="space-y-6">
      <Card className="overflow-hidden">
        <div className="border-b border-border px-4 py-4 sm:px-6">
          <h2 className="font-bold text-primary">{t.title}</h2>
          <p className="text-sm text-muted">{t.hint}</p>
        </div>
        <ul className="divide-y divide-border">
          {scopes.map((scope) => (
            <li key={scope.key} className="flex flex-col gap-3 px-4 py-4 sm:flex-row sm:items-center sm:justify-between sm:px-6">
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-semibold text-primary">{scope.title}</span>
                  <Badge tone={scope.feed ? 'success' : 'neutral'}>{scope.feed ? t.on : t.off}</Badge>
                </div>
                <p className="text-sm text-muted">{scope.retired ? t.staffFeedRetired : scope.hint}</p>
                {scope.feed && <p className="text-xs text-muted">{scope.feed.lastFetchedAt ? fmt(t.synced, { when: when(scope.feed.lastFetchedAt) }) : t.neverSynced}</p>}
              </div>
              <div className="flex shrink-0 flex-wrap gap-2">
                {scope.feed ? (
                  <>
                    {!scope.retired && (
                      <Button variant="secondary" size="sm" loading={running === `create:${scope.key}`} disabled={pending} onClick={() => setRenewing(scope)}>{t.newLink}</Button>
                    )}
                    <Button variant="ghost" size="sm" loading={running === `off:${scope.key}`} disabled={pending} onClick={() => setStopping(scope)}>{t.turnOff}</Button>
                  </>
                ) : (
                  <Button variant="dark" size="sm" loading={running === `create:${scope.key}`} disabled={pending} onClick={() => create(scope)}>{t.getLink}</Button>
                )}
              </div>
            </li>
          ))}
        </ul>
      </Card>
      <Alert tone="info">{t.privacy}</Alert>

      <ConfirmDialog
        open={!!renewing}
        onClose={() => setRenewing(null)}
        onConfirm={() => renewing && create(renewing)}
        title={t.newLinkTitle}
        description={t.newLinkBody}
        confirmLabel={t.newLink}
        cancelLabel={m.common.cancel}
        busy={pending}
      />
      <ConfirmDialog
        open={!!stopping}
        onClose={() => setStopping(null)}
        onConfirm={() => {
          const scope = stopping
          setStopping(null)
          if (scope?.feed) run(() => turnOffFeed({ businessId, feedId: scope.feed!.id }), { key: `off:${scope.key}`, success: t.turnedOff })
        }}
        title={t.turnOffTitle}
        description={t.turnOffBody}
        confirmLabel={t.turnOff}
        cancelLabel={m.common.cancel}
        destructive
        busy={pending}
      />
      <Modal open={!!url} onClose={() => setUrl(null)} title={t.linkTitle} closeLabel={m.common.close}>
        {url && (
          <div className="space-y-3">
            <Alert tone="warning">{t.linkOnce}</Alert>
            <div className="flex items-center gap-2 rounded-xl border border-border bg-surface px-3 py-2.5">
              <span className="min-w-0 flex-1 truncate font-mono text-xs text-primary" data-testid="feed-url">{url}</span>
              <CopyButton value={url} label={m.common.copy} />
            </div>
            {/* webcal:// opens the device's calendar app to subscribe */}
            <a href={url.replace(/^https?:\/\//, 'webcal://')} className="inline-block text-sm font-semibold text-primary underline">{t.openInApp}</a>
            <p className="text-xs text-muted">{t.googleHint}</p>
          </div>
        )}
      </Modal>
    </div>
  )
}
