'use client'

import { useState, useTransition } from 'react'
import { createBusinessFromDraft, loadPlaceDraft, searchBusinessPlaces, type PlaceCandidate } from '@/lib/ops/onboard'
import type { BusinessDraft } from '@/lib/places/draft'
import { VERTICALS, type Vertical } from '@/lib/businesses/model'
import { slugify, slugProblem } from '@/lib/hosts'
import { SUPPORTED_TIMEZONES } from '@/lib/time'
import { appUrl } from '@/lib/brand'
import PageHeader from '@/components/ui/PageHeader'
import { Button, ButtonLink } from '@/components/ui/Button'
import { Input, SearchInput } from '@/components/ui/Field'
import { FormField } from '@/components/ui/Form'
import { Select } from '@/components/ui/Select'
import { Alert } from '@/components/ui/Alert'
import { Card } from '@/components/ui/Card'
import { Badge } from '@/components/ui/Badge'
import { Icon, type IconName } from '@/components/ui/Icon'

const VERTICAL_LABELS: Record<Vertical, string> = { food: 'Food & bakery', beauty: 'Beauty & nails', services: 'Home & pro services', other: 'Something else' }
const VERTICAL_ICONS: Record<Vertical, IconName> = { food: 'bag', beauty: 'sparkles', services: 'settings', other: 'store' }

type Step = { kind: 'search' } | { kind: 'results'; candidates: PlaceCandidate[] } | { kind: 'draft'; draft: BusinessDraft } | { kind: 'done'; slug: string; invited: boolean }

/**
 * /ops → Onboard: search a business on Google Places, review and edit what it mapped to, then
 * create it (seedBusiness, no owner yet) and optionally invite the owner right away. Every field
 * below is editable — the draft is a starting point, never created as-is without a look.
 */
export function OnboardClient() {
  const [step, setStep] = useState<Step>({ kind: 'search' })
  const [query, setQuery] = useState('')
  const [pending, start] = useTransition()
  const [error, setError] = useState<string | null>(null)

  function search() {
    if (!query.trim()) return
    setError(null)
    start(async () => {
      const result = await searchBusinessPlaces({ query })
      if (!result.ok) return setError(describeError(result.error))
      if (!result.data.candidates.length) return setError('No matches. Try a more specific name and city.')
      setStep({ kind: 'results', candidates: result.data.candidates })
    })
  }

  function pick(placeId: string) {
    setError(null)
    start(async () => {
      const result = await loadPlaceDraft({ placeId })
      if (!result.ok) return setError(describeError(result.error))
      setStep({ kind: 'draft', draft: result.data })
    })
  }

  if (step.kind === 'done') {
    return (
      <>
        <PageHeader title="Onboard a business" />
        <Card className="space-y-3 p-6 text-center">
          <Icon name="check" className="mx-auto h-8 w-8 text-success" />
          <h2 className="text-lg font-bold text-primary">{step.slug} is live</h2>
          <p className="text-sm text-muted">{step.invited ? 'The owner has been invited and will get an email to accept.' : 'No owner was invited — do that from Settings → Team when you have an email.'}</p>
          <div className="flex justify-center gap-2 pt-2">
            <ButtonLink href={appUrl(`/${step.slug}`)} variant="dark">
              Open dashboard
            </ButtonLink>
            <Button variant="secondary" onClick={() => setStep({ kind: 'search' })}>
              Onboard another
            </Button>
          </div>
        </Card>
      </>
    )
  }

  return (
    <>
      <PageHeader title="Onboard a business" description="Find it on Google, check what came over, then create it." />
      {error && <Alert tone="danger" className="mb-4">{error}</Alert>}
      {step.kind !== 'draft' && (
        <Card className="space-y-3 p-4 sm:p-6">
          <div className="flex flex-col gap-2 sm:flex-row">
            <SearchInput value={query} onChange={(e) => setQuery(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && search()} placeholder="Business name, city" className="flex-1" />
            <Button variant="dark" loading={pending} disabled={!query.trim()} onClick={search}>
              Search
            </Button>
          </div>
          {step.kind === 'results' && (
            <ul className="divide-y divide-border rounded-xl border border-border">
              {step.candidates.map((c) => (
                <li key={c.placeId} className="flex items-center justify-between gap-3 px-4 py-3">
                  <div className="min-w-0">
                    <div className="truncate font-semibold text-primary">{c.name}</div>
                    <div className="truncate text-xs text-muted">{c.address}</div>
                  </div>
                  <Button size="sm" variant="secondary" loading={pending} onClick={() => pick(c.placeId)}>
                    Use this
                  </Button>
                </li>
              ))}
            </ul>
          )}
        </Card>
      )}
      {step.kind === 'draft' && <DraftForm draft={step.draft} onBack={() => setStep({ kind: 'search' })} onError={setError} onDone={(slug, invited) => setStep({ kind: 'done', slug, invited })} />}
    </>
  )
}

function describeError(code: string): string {
  if (code === 'places_unavailable') return 'Google Places search isn’t set up on this platform yet (GOOGLE_PLACES_API_KEY).'
  if (code === 'forbidden') return 'You don’t have permission to do that.'
  return 'Something went wrong. Please try again.'
}

function DraftForm({ draft, onBack, onError, onDone }: { draft: BusinessDraft; onBack: () => void; onError: (e: string | null) => void; onDone: (slug: string, invited: boolean) => void }) {
  const [name, setName] = useState(draft.name)
  const [slug, setSlug] = useState(slugify(draft.name))
  const [vertical, setVertical] = useState<Vertical>(draft.vertical)
  const [industry, setIndustry] = useState(draft.industry ?? '')
  const [timezone, setTimezone] = useState(draft.timezone)
  const [phone, setPhone] = useState(draft.phone ?? '')
  const [website, setWebsite] = useState(draft.website ?? '')
  const [line1, setLine1] = useState(draft.address.line1 ?? '')
  const [city, setCity] = useState(draft.address.city ?? '')
  const [state, setState] = useState(draft.address.state ?? '')
  const [postalCode, setPostalCode] = useState(draft.address.postalCode ?? '')
  const [ownerEmail, setOwnerEmail] = useState('')
  const [pending, start] = useTransition()

  const slugIssue = slugProblem(slug)

  function create() {
    onError(null)
    start(async () => {
      const result = await createBusinessFromDraft({
        placeId: draft.placeId,
        slug,
        name,
        vertical,
        industry: industry.trim() || null,
        timezone,
        locale: 'en',
        phone: phone.trim() || null,
        website: website.trim() || null,
        address: line1.trim() ? { line1: line1.trim(), line2: null, city: city.trim() || null, state: state.trim() || null, postalCode: postalCode.trim() || null, country: 'US' } : null,
        hours: draft.hours,
        reviews: draft.reviews,
        ratings: draft.rating ? [draft.rating] : [],
        ownerEmail: ownerEmail.trim() || null,
      })
      if (!result.ok) return onError(result.error === 'slug_taken' ? 'That address is already taken.' : describeError(result.error))
      onDone(result.data.slug, result.data.invited)
    })
  }

  return (
    <Card className="space-y-4 p-4 sm:p-6">
      <div className="grid gap-4 sm:grid-cols-2">
        <FormField label="Business name">{(p) => <Input {...p} value={name} onChange={(e) => setName(e.target.value)} />}</FormField>
        <FormField label="Web address" hint={slugIssue === 'reserved' ? 'That word is reserved.' : slugIssue === 'invalid' ? 'Letters, numbers and dashes.' : undefined}>
          {(p) => <Input {...p} value={slug} onChange={(e) => setSlug(e.target.value.toLowerCase().replace(/[^a-z0-9-]/g, ''))} />}
        </FormField>
      </div>
      <div className="grid gap-4 sm:grid-cols-3">
        <div>
          <span className="mb-1.5 block text-sm font-medium text-primary">Type</span>
          <div className="flex flex-wrap gap-2">
            {VERTICALS.map((v) => (
              <button
                key={v}
                type="button"
                onClick={() => setVertical(v)}
                className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1.5 text-sm font-medium transition-colors ${v === vertical ? 'border-primary bg-primary text-background' : 'border-border text-muted hover:border-primary/40'}`}
              >
                <Icon name={VERTICAL_ICONS[v]} className="h-3.5 w-3.5" />
                {VERTICAL_LABELS[v]}
              </button>
            ))}
          </div>
        </div>
        <FormField label="Industry">{(p) => <Input {...p} value={industry} onChange={(e) => setIndustry(e.target.value)} placeholder="Nail salon" />}</FormField>
        <FormField label="Time zone">{() => <Select aria-label="Time zone" options={SUPPORTED_TIMEZONES.map((t) => ({ value: t.value, label: t.label }))} value={timezone} onChange={setTimezone} />}</FormField>
      </div>
      <div className="grid gap-4 sm:grid-cols-2">
        <FormField label="Phone">{(p) => <Input {...p} value={phone} onChange={(e) => setPhone(e.target.value)} />}</FormField>
        <FormField label="Website">{(p) => <Input {...p} value={website} onChange={(e) => setWebsite(e.target.value)} />}</FormField>
      </div>
      <div className="grid gap-4 sm:grid-cols-4">
        <div className="sm:col-span-2">
          <FormField label="Address">{(p) => <Input {...p} value={line1} onChange={(e) => setLine1(e.target.value)} />}</FormField>
        </div>
        <FormField label="City">{(p) => <Input {...p} value={city} onChange={(e) => setCity(e.target.value)} />}</FormField>
        <div className="grid grid-cols-2 gap-2">
          <FormField label="State">{(p) => <Input {...p} value={state} onChange={(e) => setState(e.target.value)} />}</FormField>
          <FormField label="ZIP">{(p) => <Input {...p} value={postalCode} onChange={(e) => setPostalCode(e.target.value)} />}</FormField>
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-2 border-t border-border pt-3 text-sm text-muted">
        {draft.hours.length > 0 ? <Badge tone="success">{draft.hours.length} hours found</Badge> : <Badge tone="warning">No hours found — set them after creating</Badge>}
        {draft.reviews.length > 0 && <Badge tone="info">{draft.reviews.length} reviews</Badge>}
        {draft.rating && (
          <Badge tone="info">
            {draft.rating.rating}★ ({draft.rating.reviewCount})
          </Badge>
        )}
      </div>

      <FormField label="Invite the owner (optional)" hint="Leave blank to invite later from Settings → Team.">
        {(p) => <Input {...p} type="email" value={ownerEmail} onChange={(e) => setOwnerEmail(e.target.value)} placeholder="owner@example.com" />}
      </FormField>

      <div className="flex justify-between border-t border-border pt-4">
        <Button variant="secondary" onClick={onBack} disabled={pending}>
          Back
        </Button>
        <Button variant="dark" loading={pending} disabled={!name.trim() || !slug || !!slugIssue} onClick={create}>
          Create business
        </Button>
      </div>
    </Card>
  )
}
