'use client'

import { useEffect, useState, useSyncExternalStore, useTransition } from 'react'
import { NavLink } from '@/components/ui/navigation'
import { checkSlugAvailability, createBusiness, type SlugStatus } from '@/lib/businesses/actions'
import { VERTICALS, type Vertical } from '@/lib/businesses/model'
import { DEFAULT_PRESET_BY_VERTICAL, THEME_PRESETS } from '@/lib/branding/schema'
import { slugify } from '@/lib/hosts'
import { PLATFORM, tenantUrl } from '@/lib/brand'
import { DEFAULT_TIMEZONE, SUPPORTED_TIMEZONES } from '@/lib/time'
import { useMessages } from '@/lib/i18n/provider'
import type { Locale } from '@/lib/i18n/locale'
import { Button, ButtonLink } from '@/components/ui/Button'
import { Input } from '@/components/ui/Field'
import { FormField } from '@/components/ui/Form'
import { MoneyInput } from '@/components/ui/MoneyInput'
import { Select } from '@/components/ui/Select'
import { Alert } from '@/components/ui/Alert'
import { StepProgress } from '@/components/ui/StepProgress'
import { Icon, type IconName } from '@/components/ui/Icon'
import { cx } from '@/components/ui/cx'
import CopyButton from '@/components/ui/CopyButton'

const VERTICAL_ICONS: Record<Vertical, IconName> = { food: 'bag', beauty: 'sparkles', services: 'settings', other: 'store' }

const noopSubscribe = () => () => {}

function browserTimezone(): string {
  const tz = Intl.DateTimeFormat().resolvedOptions().timeZone
  return SUPPORTED_TIMEZONES.some((t) => t.value === tz) ? tz : DEFAULT_TIMEZONE
}

export function OnboardingWizard({ locale, hasBusinesses }: { locale: Locale; hasBusinesses: boolean }) {
  const m = useMessages()
  const o = m.onboarding
  const steps = [o.stepName, o.stepType, o.stepLook, o.stepService, o.stepDone]
  const [step, setStep] = useState(0)

  const [name, setName] = useState('')
  const [slug, setSlug] = useState('')
  const [slugEdited, setSlugEdited] = useState(false)
  const [slugStatus, setSlugStatus] = useState<SlugStatus | 'checking' | null>(null)
  // The browser's zone is the default until the owner picks one
  const browserTz = useSyncExternalStore(noopSubscribe, browserTimezone, () => DEFAULT_TIMEZONE)
  const [chosenTz, setTimezone] = useState<string | null>(null)
  const timezone = chosenTz ?? browserTz
  const [vertical, setVertical] = useState<Vertical>('beauty')
  const [presetId, setPresetId] = useState(DEFAULT_PRESET_BY_VERTICAL.beauty)
  const [serviceName, setServiceName] = useState('')
  const [priceCents, setPriceCents] = useState<number | null>(null)
  const [durationMin, setDurationMin] = useState(60)
  const [skipService, setSkipService] = useState(false)
  const [createdSlug, setCreatedSlug] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [pending, start] = useTransition()

  // Debounced availability check of the web address
  useEffect(() => {
    if (!slug) return
    const timer = setTimeout(async () => {
      setSlugStatus('checking')
      setSlugStatus(await checkSlugAvailability(slug))
    }, 300)
    return () => clearTimeout(timer)
  }, [slug])

  const effectiveStatus = slug ? slugStatus : null
  const placeholderByVertical: Record<Vertical, string> = {
    food: o.serviceNamePlaceholderFood,
    beauty: o.serviceNamePlaceholderBeauty,
    services: o.serviceNamePlaceholderServices,
    other: o.serviceNamePlaceholderServices,
  }

  function submit() {
    setError(null)
    start(async () => {
      const result = await createBusiness({
        name,
        slug,
        vertical,
        timezone,
        presetId,
        locale,
        firstService: skipService || !serviceName.trim() ? null : { name: serviceName, priceCents, durationMin: vertical === 'food' ? null : durationMin },
      })
      if (result.ok) {
        setCreatedSlug(result.data.slug)
        setStep(4)
      } else {
        setError(m.errors[result.error])
        if (result.error === 'slug_taken') setStep(0)
      }
    })
  }

  const canContinue = [
    name.trim().length > 0 && effectiveStatus === 'available',
    true,
    true,
    skipService || serviceName.trim().length > 0,
  ][step]

  return (
    <div className="rounded-3xl border border-border bg-background p-6 shadow-xl shadow-primary/5 sm:p-8">
      <StepProgress steps={steps} current={step} />
      <h1 className="mt-6 text-2xl font-extrabold tracking-tight text-primary">{o.title}</h1>
      {error && <Alert tone="danger" className="mt-4">{error}</Alert>}

      <div className="mt-6 flex flex-col gap-5">
        {step === 0 && (
          <>
            <FormField label={o.nameLabel} required>
              {(p) => (
                <Input
                  {...p}
                  autoFocus
                  placeholder={o.namePlaceholder}
                  value={name}
                  onChange={(e) => {
                    setName(e.target.value)
                    if (!slugEdited) setSlug(slugify(e.target.value))
                  }}
                />
              )}
            </FormField>
            <FormField
              label={o.addressLabel}
              hint={o.addressHint}
              error={effectiveStatus && effectiveStatus !== 'available' && effectiveStatus !== 'checking' ? { taken: o.addressTaken, reserved: o.addressReserved, invalid: o.addressInvalid }[effectiveStatus] : null}
            >
              {(p) => (
                <div className="flex items-center gap-2">
                  <Input
                    {...p}
                    className="min-w-0 flex-1 font-mono"
                    value={slug}
                    onChange={(e) => {
                      setSlugEdited(true)
                      setSlug(e.target.value.toLowerCase().replace(/[^a-z0-9-]/g, ''))
                    }}
                  />
                  <span className="shrink-0 text-sm text-muted">.{PLATFORM.rootDomain}</span>
                </div>
              )}
            </FormField>
            {effectiveStatus === 'checking' && <p className="-mt-3 text-xs text-muted">{o.checking}</p>}
            {effectiveStatus === 'available' && (
              <p className="-mt-3 inline-flex items-center gap-1 text-xs font-semibold text-success">
                <Icon name="check" className="h-3.5 w-3.5" /> {o.addressAvailable}
              </p>
            )}
            <FormField label={o.timezoneLabel}>
              {() => (
                <Select
                  aria-label={o.timezoneLabel}
                  options={SUPPORTED_TIMEZONES.map((t) => ({ value: t.value, label: t.label }))}
                  value={timezone}
                  onChange={setTimezone}
                />
              )}
            </FormField>
          </>
        )}

        {step === 1 && (
          <fieldset>
            <legend className="mb-3 text-sm font-semibold">{o.typeLabel}</legend>
            <div className="grid gap-3 sm:grid-cols-2">
              {VERTICALS.map((v) => (
                <button
                  key={v}
                  type="button"
                  aria-pressed={vertical === v}
                  onClick={() => {
                    setVertical(v)
                    setPresetId(DEFAULT_PRESET_BY_VERTICAL[v])
                  }}
                  className={cx(
                    'flex items-start gap-3 rounded-2xl border p-4 text-left transition-colors',
                    vertical === v ? 'border-primary bg-primary/5 ring-2 ring-primary' : 'border-border hover:border-muted/50',
                  )}
                >
                  <Icon name={VERTICAL_ICONS[v]} className="mt-0.5 h-5 w-5 text-accent-dark" />
                  <span>
                    <span className="block font-semibold text-primary">{m.verticals[v]}</span>
                    <span className="mt-0.5 block text-sm text-muted">{m.verticalHints[v]}</span>
                  </span>
                </button>
              ))}
            </div>
          </fieldset>
        )}

        {step === 2 && (
          <fieldset>
            <legend className="text-sm font-semibold">{o.lookLabel}</legend>
            <p className="mb-3 text-sm text-muted">{o.lookHint}</p>
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
              {THEME_PRESETS.map((preset) => (
                <button
                  key={preset.id}
                  type="button"
                  aria-pressed={presetId === preset.id}
                  onClick={() => setPresetId(preset.id)}
                  className={cx('overflow-hidden rounded-2xl border text-left transition', presetId === preset.id ? 'ring-2 ring-primary' : 'border-border hover:border-muted/50')}
                >
                  <span className="block p-3" style={{ background: preset.palette.background, color: preset.palette.text }}>
                    <span className="block truncate text-sm font-bold" style={{ fontFamily: preset.fonts.heading }}>{name || preset.name}</span>
                    <span className="mt-2 inline-block rounded-full px-2.5 py-1 text-[11px] font-semibold" style={{ background: preset.palette.primary, color: '#fff' }}>
                      Book
                    </span>
                  </span>
                  <span className="block border-t border-border px-3 py-1.5 text-xs font-medium text-muted">{preset.name}</span>
                </button>
              ))}
            </div>
          </fieldset>
        )}

        {step === 3 && (
          <>
            <p className="text-sm font-semibold">{o.serviceLabel}</p>
            {!skipService && (
              <>
                <FormField label={o.serviceNameLabel}>
                  {(p) => <Input {...p} placeholder={placeholderByVertical[vertical]} value={serviceName} onChange={(e) => setServiceName(e.target.value)} />}
                </FormField>
                <div className="grid gap-4 sm:grid-cols-2">
                  <FormField label={o.priceLabel}>{(p) => <MoneyInput {...p} value={priceCents} onChange={setPriceCents} />}</FormField>
                  {vertical !== 'food' && (
                    <FormField label={o.durationLabel}>
                      {(p) => <Input {...p} type="number" min={5} step={5} value={durationMin} onChange={(e) => setDurationMin(Number(e.target.value))} />}
                    </FormField>
                  )}
                </div>
              </>
            )}
            <label className="inline-flex items-center gap-2 text-sm text-muted">
              <input type="checkbox" checked={skipService} onChange={(e) => setSkipService(e.target.checked)} className="accent-primary" />
              {o.skipService}
            </label>
          </>
        )}

        {step === 4 && createdSlug && (
          <div className="text-center">
            <span className="mx-auto inline-flex h-14 w-14 items-center justify-center rounded-full bg-success-soft text-success">
              <Icon name="check" className="h-7 w-7" />
            </span>
            <h2 className="mt-4 text-xl font-bold text-primary">{o.doneTitle}</h2>
            <p className="mt-1 text-muted">{o.doneBody}</p>
            <div className="mx-auto mt-5 flex max-w-md items-center gap-2 rounded-xl border border-border bg-surface px-4 py-3">
              <a href={tenantUrl(createdSlug)} target="_blank" rel="noreferrer" className="min-w-0 flex-1 truncate text-left font-mono text-sm text-primary underline-offset-4 hover:underline">
                {tenantUrl(createdSlug).replace(/^https?:\/\//, '')}
              </a>
              <CopyButton value={tenantUrl(createdSlug)} label={m.common.copy} />
            </div>
            <ButtonLink href={`/${createdSlug}`} variant="dark" size="lg" className="mt-6">{o.goToDashboard}</ButtonLink>
          </div>
        )}
      </div>

      {step < 4 && (
        <div className="mt-8 flex items-center justify-between gap-3 border-t border-border pt-6">
          {step > 0 ? (
            <Button variant="subtle" onClick={() => setStep(step - 1)} disabled={pending}>
              <Icon name="arrowLeft" className="h-4 w-4" /> {m.common.back}
            </Button>
          ) : hasBusinesses ? (
            <NavLink href="/" className="text-sm text-muted hover:text-primary">{m.common.cancel}</NavLink>
          ) : (
            <span />
          )}
          {step < 3 ? (
            <Button variant="dark" onClick={() => setStep(step + 1)} disabled={!canContinue}>
              {m.common.continue} <Icon name="arrowRight" className="h-4 w-4" />
            </Button>
          ) : (
            <Button variant="primary" onClick={submit} disabled={!canContinue || pending}>
              {pending ? o.creating : o.create}
            </Button>
          )}
        </div>
      )}
    </div>
  )
}
