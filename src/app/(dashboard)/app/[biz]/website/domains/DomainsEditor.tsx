'use client'

import { useEffect, useState } from 'react'
import { checkSlugAvailability, type SlugStatus } from '@/lib/businesses/actions'
import { addDomain, refreshDomain, removeDomain, renameSlug, setPrimaryDomain } from '@/lib/domains/actions'
import type { DomainView } from '@/lib/domains/data'
import type { DomainState } from '@/lib/domains/model'
import { PLATFORM, tenantHost } from '@/lib/brand'
import { useTranslation } from '@/lib/i18n/provider'
import { fmt } from '@/lib/i18n/locale'
import { Card } from '@/components/ui/Card'
import { Badge } from '@/components/ui/Badge'
import { Button } from '@/components/ui/Button'
import { Input } from '@/components/ui/Field'
import { FormField } from '@/components/ui/Form'
import { Icon } from '@/components/ui/Icon'
import { Alert } from '@/components/ui/Alert'
import { Modal } from '@/components/ui/Modal'
import { ConfirmDialog } from '@/components/ui/ConfirmDialog'
import CopyButton from '@/components/ui/CopyButton'
import { useActionRunner } from '@/components/dashboard/useActionRunner'
import type { Tone } from '@/components/ui/tones'

const STATE_TONE: Record<DomainState, Tone> = {
  pending_verification: 'warning',
  pending_dns: 'warning',
  live: 'success',
  error: 'danger',
  paused: 'neutral',
}

/**
 * Website → Domains: the business's own `<slug>.<root>` address (every plan), and any custom domain
 * it brings (the `customDomain` feature: `domains` is null when the plan doesn't include it).
 */
export function DomainsEditor({ businessId, slug, domains }: { businessId: string; slug: string; domains: DomainView[] | null }) {
  const { m } = useTranslation()
  const t = m.websiteDomains
  const { run, pending, running } = useActionRunner()
  const [renaming, setRenaming] = useState(false)
  const [newHostname, setNewHostname] = useState('')
  const [removing, setRemoving] = useState<DomainView | null>(null)

  function add() {
    const hostname = newHostname.trim()
    if (!hostname) return
    run(() => addDomain({ businessId, hostname }), { key: 'add', success: t.added, onSuccess: () => setNewHostname('') })
  }

  return (
    <div className="space-y-6">
      <Card className="space-y-3 p-4 sm:p-6">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="font-bold text-primary">{t.addressTitle}</h2>
            <p className="text-sm text-muted">{t.addressHint}</p>
          </div>
          <Button variant="secondary" size="sm" onClick={() => setRenaming(true)}>
            {t.change}
          </Button>
        </div>
        <div className="flex items-center gap-2 rounded-xl border border-border bg-surface px-3 py-2.5">
          <span className="min-w-0 flex-1 truncate font-mono text-sm text-primary">{tenantHost(slug)}</span>
          <CopyButton value={`https://${tenantHost(slug)}`} label={m.common.copy} />
        </div>
      </Card>

      {domains ? (
        <Card className="overflow-hidden">
          <div className="border-b border-border px-4 py-4 sm:px-6">
            <h2 className="font-bold text-primary">{t.customTitle}</h2>
            <p className="text-sm text-muted">{t.customHint}</p>
          </div>
          <div className="flex flex-col gap-2 border-b border-border px-4 py-4 sm:flex-row sm:px-6">
            <Input value={newHostname} onChange={(e) => setNewHostname(e.target.value)} placeholder={t.addPlaceholder} className="min-w-0 flex-1 font-mono" onKeyDown={(e) => e.key === 'Enter' && add()} />
            <Button variant="dark" loading={running === 'add'} disabled={pending || !newHostname.trim()} onClick={add}>
              {t.add}
            </Button>
          </div>
          {domains.length === 0 ? (
            <p className="px-4 py-6 text-sm text-muted sm:px-6">{t.empty}</p>
          ) : (
            <ul className="divide-y divide-border">
              {domains.map((d) => (
                <DomainCard key={d.id} domain={d} businessId={businessId} onRemove={() => setRemoving(d)} />
              ))}
            </ul>
          )}
        </Card>
      ) : (
        <Card className="p-4 sm:p-6">
          <h2 className="font-bold text-primary">{t.customTitle}</h2>
          <p className="text-sm text-muted">{t.customNotOnPlan}</p>
        </Card>
      )}

      <RenameDialog open={renaming} onClose={() => setRenaming(false)} businessId={businessId} currentSlug={slug} />

      <ConfirmDialog
        open={!!removing}
        onClose={() => setRemoving(null)}
        onConfirm={() => {
          const domain = removing
          setRemoving(null)
          if (domain) run(() => removeDomain({ businessId, domainId: domain.id }), { key: `remove:${domain.id}`, success: t.removed })
        }}
        title={t.removeTitle}
        description={t.removeBody}
        confirmLabel={t.remove}
        cancelLabel={m.common.cancel}
        destructive
        busy={pending}
      />
    </div>
  )
}

function DomainCard({ domain, businessId, onRemove }: { domain: DomainView; businessId: string; onRemove: () => void }) {
  const { m } = useTranslation()
  const t = m.websiteDomains
  const { run, pending, running } = useActionRunner()
  const { state, records } = domain
  const label = { pending_verification: t.statusPendingVerification, pending_dns: t.statusPendingDns, live: t.statusLive, error: t.statusError, paused: t.statusPaused }[state]
  const key = domain.id

  return (
    <li className="flex flex-col gap-3 px-4 py-4 sm:px-6">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <span className="truncate font-mono font-semibold text-primary">{domain.hostname}</span>
            <Badge tone={STATE_TONE[state]}>{label}</Badge>
            {domain.isPrimary && <Badge tone="highlight">{t.primary}</Badge>}
          </div>
        </div>
        <div className="flex shrink-0 flex-wrap gap-2">
          <Button
            variant="ghost"
            size="sm"
            loading={running === `refresh:${key}`}
            disabled={pending}
            onClick={() => run(() => refreshDomain({ businessId, domainId: key }), { key: `refresh:${key}` })}
          >
            {state === 'paused' ? t.checkAgain : t.refresh}
          </Button>
          {state === 'live' && !domain.isPrimary && (
            <Button
              variant="secondary"
              size="sm"
              loading={running === `primary:${key}`}
              disabled={pending}
              onClick={() => run(() => setPrimaryDomain({ businessId, domainId: key }), { key: `primary:${key}`, success: m.common.saved })}
            >
              {t.makePrimary}
            </Button>
          )}
          <Button variant="ghost" size="sm" disabled={pending} onClick={onRemove}>
            {t.remove}
          </Button>
        </div>
      </div>
      {records.length > 0 && (
        <Alert tone="info">
          <p className="mb-2">{state === 'paused' ? t.pausedNote : fmt(t.dnsIntro, { domain: domain.hostname })}</p>
          {records.some((r) => r.type === 'TXT') && <p className="mb-2 text-xs text-muted">{t.dnsTxtNote}</p>}
          <div className="overflow-x-auto">
            <table className="w-full min-w-[280px] text-left text-sm">
              <thead>
                <tr className="text-xs text-muted">
                  <th className="pb-1 pr-3 font-medium">{t.dnsType}</th>
                  <th className="pb-1 pr-3 font-medium">{t.dnsName}</th>
                  <th className="pb-1 font-medium">{t.dnsValue}</th>
                </tr>
              </thead>
              <tbody>
                {records.map((r) => (
                  <tr key={`${r.type}-${r.name}-${r.value}`} className="align-top">
                    <td className="py-1 pr-3 font-mono">{r.type}</td>
                    <td className="py-1 pr-3 font-mono">{r.name}</td>
                    <td className="py-1 font-mono break-all">
                      <span className="mr-1">{r.value}</span>
                      <CopyButton value={r.value} label={m.common.copy} />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Alert>
      )}
    </li>
  )
}

/**
 * The Modal shell stays mounted so close animations work; the form is `open`'s only child, which
 * Modal only renders while open — so its state (the slug being typed, the check in progress)
 * starts fresh every time, with no reset effect needed.
 */
function RenameDialog({ open, onClose, businessId, currentSlug }: { open: boolean; onClose: () => void; businessId: string; currentSlug: string }) {
  const { m } = useTranslation()
  return (
    <Modal open={open} onClose={onClose} title={m.websiteDomains.renameTitle} closeLabel={m.common.close}>
      {open && <RenameForm onClose={onClose} businessId={businessId} currentSlug={currentSlug} />}
    </Modal>
  )
}

function RenameForm({ onClose, businessId, currentSlug }: { onClose: () => void; businessId: string; currentSlug: string }) {
  const { m } = useTranslation()
  const t = m.websiteDomains
  const o = m.onboarding
  const { run, pending } = useActionRunner()
  const [slug, setSlug] = useState(currentSlug)
  const [status, setStatus] = useState<SlugStatus | 'checking' | null>(null)

  // Mirrors the onboarding wizard's own debounce: setState happens inside the timeout, not
  // synchronously in the effect body.
  useEffect(() => {
    if (slug === currentSlug || !slug) return
    const timer = setTimeout(async () => {
      setStatus('checking')
      setStatus(await checkSlugAvailability(slug))
    }, 300)
    return () => clearTimeout(timer)
  }, [slug, currentSlug])

  const canSave = slug !== currentSlug && status === 'available'

  return (
    <div className="space-y-3">
      <FormField
        label={o.addressLabel}
        hint={t.renameHint}
        error={status && status !== 'available' && status !== 'checking' ? { taken: o.addressTaken, reserved: o.addressReserved, invalid: o.addressInvalid }[status] : null}
      >
        {(p) => (
          <div className="flex items-center gap-2">
            <Input {...p} className="min-w-0 flex-1 font-mono" value={slug} onChange={(e) => setSlug(e.target.value.toLowerCase().replace(/[^a-z0-9-]/g, ''))} />
            <span className="shrink-0 text-sm text-muted">.{PLATFORM.rootDomain}</span>
          </div>
        )}
      </FormField>
      {status === 'checking' && <p className="text-xs text-muted">{o.checking}</p>}
      {status === 'available' && (
        <p className="inline-flex items-center gap-1 text-xs font-semibold text-success">
          <Icon name="check" className="h-3.5 w-3.5" /> {o.addressAvailable}
        </p>
      )}
      <div className="flex justify-end gap-2">
        <Button variant="secondary" onClick={onClose} disabled={pending}>
          {m.common.cancel}
        </Button>
        <Button
          variant="dark"
          loading={pending}
          disabled={!canSave}
          onClick={() => run(() => renameSlug({ businessId, slug }), { key: 'rename', success: t.renamed, onSuccess: onClose })}
        >
          {pending ? t.renameSaving : t.renameSave}
        </Button>
      </div>
    </div>
  )
}
