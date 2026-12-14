'use client'

import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { useTranslation } from '@/lib/i18n/provider'
import { fmt } from '@/lib/i18n/locale'
import { formatMoney } from '@/lib/money'
import { addDays, formatTime, localDateOf } from '@/lib/time'
import { planBooking } from '@/lib/booking/plan'
import { priceLine, validateSelections, type Selections } from '@/lib/booking/pricing'
import { checkAnswers, type AnswerProblem } from '@/lib/booking/intake'
import { METHOD_LABELS, type BookingSettings } from '@/lib/booking/settings'
import type { BookingFlowData, PublicProvider } from '@/lib/booking/public'
import { getAvailability, submitBooking, type BookingResult, type DayAvailability } from '@/lib/booking/flow-actions'
import { durationLabel, priceLabel } from '@/lib/catalog/present'
import { mediaUrl } from '@/lib/media'
import type { CatalogItem } from '@/lib/catalog/schema'
import { cx } from '@/components/ui/cx'
import { Icon } from '@/components/ui/Icon'
import { StepProgress } from '@/components/ui/StepProgress'
import { Spinner } from '@/components/ui/Spinner'
import { siteButtonClasses } from '../primitives'
import { DetailsStep, type Booker } from './DetailsStep'
import { ExtrasStep } from './ExtrasStep'
import { BookingDone } from './BookingDone'
import { WEEK, dayChip } from './shared'

type StepId = 'service' | 'addOns' | 'provider' | 'time' | 'details' | 'extras' | 'deposit'

/**
 * The /book flow on a tenant site, mobile first: service → options → who → time → details (with
 * the emailed code) → questions and policies → deposit → done. Steps that don't apply are skipped
 * (a solo business never sees "who"). Every price and time shown here is recomputed on the server
 * before the booking is created.
 */
export function BookingFlow({ data }: { data: BookingFlowData }) {
  const { m, locale } = useTranslation()
  const b = m.book
  const settings = useMemo(() => ({ ...data.settings, notifyOwnerEmail: null }) as BookingSettings, [data.settings])

  const [itemId, setItemId] = useState<string | null>(data.initialItemId)
  const [selections, setSelections] = useState<Selections>({})
  const [staffId, setStaffId] = useState<string | null>(null)
  const [slot, setSlot] = useState<{ start: string; staffIds: string[] } | null>(null)
  // After "that time was just taken", the time step reopens on the same day
  const [retryDate, setRetryDate] = useState<string | null>(null)
  const [booker, setBooker] = useState<Booker | null>(data.booker ? { channel: data.booker.channel, destination: data.booker.destination } : null)
  const [name, setName] = useState(data.booker?.name ?? '')
  const [phone, setPhone] = useState(data.booker?.phone ?? '')
  const [notes, setNotes] = useState('')
  const [answers, setAnswers] = useState<Record<string, string>>({})
  const [accepted, setAccepted] = useState(false)
  // A deep link (/book/<service>) starts right after the service step
  const [stepId, setStepId] = useState<StepId>(() => (data.initialItemId ? stepAfterService(data, data.initialItemId) : 'service'))
  const [showErrors, setShowErrors] = useState(false)
  const [submitting, setSubmitting] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [result, setResult] = useState<BookingResult | null>(null)
  const topRef = useRef<HTMLDivElement>(null)

  const item = data.items.find((i) => i.id === itemId) ?? null
  const providers = item ? data.providers[item.id] ?? [] : []
  const askProvider = providers.length > 1
  const provider = askProvider ? providers.find((p) => p.id === staffId) ?? null : providers[0] ?? null
  const hasExtras = !!item && (item.customFields.length > 0 || settings.policies.length > 0)

  const planned = item ? planBooking({ item, selections, provider, settings, cardAvailable: data.cardAvailable }) : null
  const plan = planned?.ok ? planned.plan : null
  const line = item ? priceLine({ item, selections, quantity: 1, staffOverride: provider?.override ?? null }) : null

  const steps: StepId[] = ['service']
  if (item?.optionGroups.length) steps.push('addOns')
  if (askProvider) steps.push('provider')
  steps.push('time', 'details')
  if (hasExtras) steps.push('extras')
  if (plan && plan.deposit.cents > 0) steps.push('deposit')
  const index = Math.max(0, steps.indexOf(stepId))
  const isLast = index === steps.length - 1

  function go(to: StepId) {
    setShowErrors(false)
    setError(null)
    setStepId(to)
    topRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' })
  }

  const selectionProblems = item ? validateSelections(item.optionGroups, selections) : []
  const answerCheck = item
    ? checkAnswers(item.customFields, Object.entries(answers).map(([fieldId, value]) => ({ fieldId, value })), data.businessId)
    : { problems: {} as Record<string, AnswerProblem> }

  function stepProblem(id: StepId): string | null {
    switch (id) {
      case 'service':
        return item ? null : b.chooseService
      case 'addOns':
        return selectionProblems.length ? b.selectionProblem : null
      case 'provider':
        return null
      case 'time':
        return slot ? null : b.chooseTime
      case 'details':
        if (!booker) return b.verifyFirst
        return name.trim() ? null : b.nameRequired
      case 'extras':
        if (Object.keys(answerCheck.problems).length) return b.selectionProblem
        return settings.policies.length && !accepted ? b.mustAgree : null
      case 'deposit':
        return null
    }
  }

  async function next() {
    const problem = stepProblem(stepId)
    if (problem) {
      setShowErrors(true)
      setError(problem)
      return
    }
    if (!isLast) return go(steps[index + 1])
    await submit()
  }

  async function submit() {
    if (!item || !slot) return
    setSubmitting(true)
    setError(null)
    const res = await submitBooking({
      businessId: data.businessId,
      itemId: item.id,
      selections,
      staffId: askProvider ? staffId : null,
      start: slot.start,
      name: name.trim(),
      phone: phone.trim() || null,
      notes: notes.trim() || null,
      answers: Object.entries(answers).map(([fieldId, value]) => ({ fieldId, value })),
      acceptPolicies: accepted,
    })
    setSubmitting(false)
    if (res.ok) {
      setResult(res.data)
      topRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' })
      return
    }
    if (res.error === 'slot_taken' || res.error === 'not_available' || res.error === 'daily_cap') {
      setRetryDate(localDateOf(new Date(slot.start), data.timezone))
      setSlot(null)
      setStepId('time')
      setError(res.error === 'daily_cap' ? m.errors.daily_cap : b.timeGone)
      return
    }
    if (res.error === 'unauthenticated') {
      setBooker(null)
      setStepId('details')
      setError(b.verifyFirst)
      return
    }
    setError(m.errors[res.error] ?? m.errors.unknown)
  }

  function chooseItem(id: string) {
    if (id !== itemId) {
      setItemId(id)
      setSelections({})
      setStaffId(null)
      setSlot(null)
      setAnswers({})
    }
    go(stepAfterService(data, id))
  }

  if (result && item) {
    return (
      <div ref={topRef} className="mx-auto w-full max-w-2xl px-4 py-10 sm:px-6">
        <BookingDone result={result} item={item} timezone={data.timezone} businessName={data.businessName} />
      </div>
    )
  }

  const labels: Record<StepId, string> = {
    service: b.steps.service,
    addOns: b.steps.addOns,
    provider: b.steps.provider,
    time: b.steps.time,
    details: b.steps.details,
    extras: settings.policies.length ? b.steps.policies : b.intakeTitle,
    deposit: b.steps.deposit,
  }

  return (
    <div ref={topRef} className="mx-auto w-full max-w-5xl scroll-mt-24 px-4 pb-32 pt-8 sm:px-6 lg:pb-12">
      <h1 className="font-heading text-3xl font-bold md:text-4xl">{b.title}</h1>
      <StepProgress tone="site" className="mt-5" steps={steps.map((s) => labels[s])} current={index} />

      <div className="mt-8 grid gap-8 lg:grid-cols-[minmax(0,1fr)_320px]">
        <div className="min-w-0">
          {stepId === 'service' && <ServiceStep data={data} selected={itemId} onChoose={chooseItem} />}
          {stepId === 'addOns' && item && (
            <OptionsStep item={item} selections={selections} onChange={(s) => { setSelections(s); setSlot(null) }} showErrors={showErrors} problems={selectionProblems.map((p) => p.groupId)} />
          )}
          {stepId === 'provider' && (
            <ProviderStep providers={providers} staffId={staffId} onChoose={(id) => { setStaffId(id); setSlot(null); go('time') }} />
          )}
          {stepId === 'time' && item && (
            <TimeStep
              key={retryDate ?? 'first'}
              initialDate={retryDate}
              data={data}
              itemId={item.id}
              selections={selections}
              staffId={askProvider ? staffId : null}
              slot={slot}
              onPick={(s) => { setSlot(s); setError(null) }}
            />
          )}
          {stepId === 'details' && (
            <DetailsStep
              businessId={data.businessId}
              phoneEnabled={data.phoneEnabled}
              booker={booker}
              onBooker={setBooker}
              name={name}
              setName={setName}
              phone={phone}
              setPhone={setPhone}
              notes={notes}
              setNotes={setNotes}
              showErrors={showErrors}
            />
          )}
          {stepId === 'extras' && item && (
            <ExtrasStep
              businessId={data.businessId}
              fields={item.customFields}
              answers={answers}
              setAnswer={(id, v) => setAnswers((a) => ({ ...a, [id]: v }))}
              problems={showErrors ? answerCheck.problems : {}}
              policies={settings.policies}
              accepted={accepted}
              setAccepted={setAccepted}
            />
          )}
          {stepId === 'deposit' && plan && <DepositStep plan={plan} settings={settings} businessName={data.businessName} />}

          {error && (
            <p role="alert" className="mt-6 rounded-xl border border-site-border bg-site-surface px-4 py-3 text-sm font-medium">
              {error}
            </p>
          )}
        </div>

        <aside className="hidden lg:block">
          <div className="sticky top-24 rounded-xl border border-site-border bg-site-surface p-5">
            <Summary item={item} line={line} provider={askProvider ? provider : null} slot={slot} timezone={data.timezone} plan={plan} />
          </div>
        </aside>
      </div>

      {stepId !== 'service' && (
        <div className="fixed inset-x-0 bottom-0 z-30 border-t border-site-border bg-site-bg/95 px-4 py-3 backdrop-blur lg:static lg:mt-8 lg:border-0 lg:bg-transparent lg:p-0 lg:backdrop-blur-none">
          <div className="mx-auto flex max-w-5xl items-center gap-3">
            <button type="button" onClick={() => go(steps[index - 1])} className={siteButtonClasses('outline')} disabled={submitting}>
              {b.back}
            </button>
            <div className="min-w-0 flex-1 text-sm lg:hidden">
              {item && line && (
                <>
                  <p className="truncate font-semibold">{item.name}</p>
                  <p className="text-site-muted">{totalLabel(line.lineTotalCents, plan?.pricing.isEstimate ?? item.priceType !== 'fixed', m, locale)}</p>
                </>
              )}
            </div>
            <button type="button" onClick={next} disabled={submitting} className={cx(siteButtonClasses('solid'), 'lg:ml-auto', submitting && 'opacity-60')}>
              {submitting && <Spinner className="h-4 w-4" />}
              {isLast ? (plan?.status === 'confirmed' ? b.confirm : b.request) : b.next}
            </button>
          </div>
        </div>
      )}
    </div>
  )
}

function stepAfterService(data: BookingFlowData, itemId: string): StepId {
  const item = data.items.find((i) => i.id === itemId)
  if (item?.optionGroups.length) return 'addOns'
  return (data.providers[itemId]?.length ?? 0) > 1 ? 'provider' : 'time'
}

function totalLabel(cents: number, estimate: boolean, m: ReturnType<typeof useTranslation>['m'], locale: string): string {
  const amount = formatMoney(cents, locale)
  return estimate ? fmt(m.common.from, { price: amount }) : amount
}

function Card({ selected, onClick, children, className }: { selected?: boolean; onClick?: () => void; children: ReactNode; className?: string }) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={selected}
      className={cx(
        'flex w-full items-start gap-4 rounded-xl border bg-site-bg p-4 text-left transition hover:border-brand focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand',
        selected ? 'border-brand ring-2 ring-brand' : 'border-site-border',
        className,
      )}
    >
      {children}
    </button>
  )
}

function StepTitle({ children, hint }: { children: ReactNode; hint?: ReactNode }) {
  return (
    <div className="mb-5">
      <h2 className="font-heading text-xl font-semibold md:text-2xl">{children}</h2>
      {hint && <p className="mt-1 text-sm text-site-muted">{hint}</p>}
    </div>
  )
}

function ServiceStep({ data, selected, onChoose }: { data: BookingFlowData; selected: string | null; onChoose: (id: string) => void }) {
  const { m, locale } = useTranslation()
  const groups = useMemo(() => {
    const byCategory = new Map<string | null, CatalogItem[]>()
    for (const item of [...data.items].sort((a, b) => a.sort - b.sort || a.name.localeCompare(b.name))) {
      const key = data.categories.some((c) => c.id === item.categoryId) ? item.categoryId : null
      byCategory.set(key, [...(byCategory.get(key) ?? []), item])
    }
    const ordered = [...data.categories].sort((a, b) => a.sort - b.sort)
    return [...ordered.filter((c) => byCategory.has(c.id)).map((c) => ({ name: c.name, items: byCategory.get(c.id)! })), ...(byCategory.has(null) ? [{ name: null, items: byCategory.get(null)! }] : [])]
  }, [data.items, data.categories])

  return (
    <div>
      <StepTitle>{m.book.chooseService}</StepTitle>
      <div className="space-y-8">
        {groups.map((g) => (
          <div key={g.name ?? 'other'}>
            {g.name && groups.length > 1 && <h3 className="mb-3 text-sm font-semibold uppercase tracking-wider text-site-muted">{g.name}</h3>}
            <div className="grid gap-3">
              {g.items.map((item) => {
                const photo = mediaUrl(item.photos[0]?.path ?? null)
                return (
                  <Card key={item.id} selected={selected === item.id} onClick={() => onChoose(item.id)}>
                        {/* eslint-disable-next-line @next/next/no-img-element -- owner uploads */}
                    {photo && <img src={photo} alt="" className="h-16 w-16 shrink-0 rounded-xl object-cover" />}
                    <span className="min-w-0 flex-1">
                      <span className="block font-semibold">{item.name}</span>
                      {item.description && <span className="mt-0.5 line-clamp-2 block text-sm text-site-muted">{item.description}</span>}
                      <span className="mt-1.5 flex flex-wrap gap-x-3 text-sm">
                        <span className="font-semibold text-brand">{priceLabel(item, m, locale)}</span>
                        {durationLabel(item.durationMin, m) && <span className="text-site-muted">{durationLabel(item.durationMin, m)}</span>}
                      </span>
                    </span>
                    <Icon name="chevronRight" className="mt-1 h-5 w-5 shrink-0 text-site-muted" />
                  </Card>
                )
              })}
            </div>
          </div>
        ))}
      </div>
    </div>
  )
}

function OptionsStep({ item, selections, onChange, showErrors, problems }: { item: CatalogItem; selections: Selections; onChange: (s: Selections) => void; showErrors: boolean; problems: string[] }) {
  const { m, locale } = useTranslation()
  const b = m.book
  function toggle(groupId: string, optionId: string, single: boolean, max: number | null) {
    const chosen = selections[groupId] ?? []
    let nextChosen: string[]
    if (single) nextChosen = chosen.includes(optionId) ? [] : [optionId]
    else if (chosen.includes(optionId)) nextChosen = chosen.filter((id) => id !== optionId)
    else if (max !== null && chosen.length >= max) return
    else nextChosen = [...chosen, optionId]
    onChange({ ...selections, [groupId]: nextChosen })
  }
  return (
    <div>
      <StepTitle>{fmt(b.chooseAddOns, { service: item.name })}</StepTitle>
      <div className="space-y-7">
        {item.optionGroups.map((g) => {
          const single = g.maxSelect === 1
          const min = Math.max(g.minSelect, g.required ? 1 : 0)
          const hint = single ? b.pickOne : g.maxSelect ? fmt(b.pickUpTo, { n: g.maxSelect }) : min > 1 ? fmt(b.pickAtLeast, { n: min }) : null
          const invalid = showErrors && problems.includes(g.id)
          return (
            <fieldset key={g.id}>
              <legend className="flex w-full items-baseline justify-between gap-3">
                <span className="font-semibold">{g.name}</span>
                <span className={cx('text-xs font-semibold uppercase tracking-wider', invalid ? 'text-brand' : 'text-site-muted')}>
                  {[min > 0 ? b.required : b.optional, hint].filter(Boolean).join(' · ')}
                </span>
              </legend>
              <div className="mt-3 grid gap-2 sm:grid-cols-2">
                {g.options.map((o) => {
                  const on = (selections[g.id] ?? []).includes(o.id)
                  return (
                    <Card key={o.id} selected={on} onClick={() => toggle(g.id, o.id, single, g.maxSelect)} className="items-center py-3">
                      <span className={cx('flex h-5 w-5 shrink-0 items-center justify-center border-2', single ? 'rounded-full' : 'rounded', on ? 'border-brand bg-brand text-brand-contrast' : 'border-site-border')}>
                        {on && <Icon name="check" className="h-3.5 w-3.5" />}
                      </span>
                      <span className="min-w-0 flex-1">{o.label}</span>
                      <span className="shrink-0 text-right text-sm text-site-muted">
                        {o.priceDeltaCents !== 0 && <span className="block">{o.priceDeltaCents > 0 ? '+' : '−'}{formatMoney(Math.abs(o.priceDeltaCents), locale)}</span>}
                        {o.durationDeltaMin > 0 && <span className="block">{fmt(b.plusTime, { n: o.durationDeltaMin })}</span>}
                      </span>
                    </Card>
                  )
                })}
              </div>
            </fieldset>
          )
        })}
      </div>
    </div>
  )
}

function Avatar({ provider }: { provider: Pick<PublicProvider, 'name' | 'photo' | 'color'> }) {
  const photo = mediaUrl(provider.photo)
  // eslint-disable-next-line @next/next/no-img-element -- owner uploads
  if (photo) return <img src={photo} alt="" className="h-12 w-12 shrink-0 rounded-full object-cover" />
  return (
    <span className="flex h-12 w-12 shrink-0 items-center justify-center rounded-full text-lg font-semibold text-white" style={{ backgroundColor: provider.color }}>
      {provider.name.slice(0, 1).toUpperCase()}
    </span>
  )
}

function ProviderStep({ providers, staffId, onChoose }: { providers: PublicProvider[]; staffId: string | null; onChoose: (id: string | null) => void }) {
  const { m } = useTranslation()
  return (
    <div>
      <StepTitle>{m.book.chooseProvider}</StepTitle>
      <div className="grid gap-3">
        <Card selected={staffId === null} onClick={() => onChoose(null)} className="items-center">
          <span className="flex h-12 w-12 shrink-0 items-center justify-center rounded-full bg-site-surface text-brand">
            <Icon name="users" className="h-6 w-6" />
          </span>
          <span className="min-w-0 flex-1">
            <span className="block font-semibold">{m.book.anyProvider}</span>
            <span className="block text-sm text-site-muted">{m.book.anyProviderHint}</span>
          </span>
        </Card>
        {providers.map((p) => (
          <Card key={p.id} selected={staffId === p.id} onClick={() => onChoose(p.id)} className="items-center">
            <Avatar provider={p} />
            <span className="min-w-0 flex-1">
              <span className="block font-semibold">{p.name}</span>
              {p.bio && <span className="line-clamp-2 block text-sm text-site-muted">{p.bio}</span>}
            </span>
          </Card>
        ))}
      </div>
    </div>
  )
}

function TimeStep({ initialDate, data, itemId, selections, staffId, slot, onPick }: {
  initialDate: string | null
  data: BookingFlowData
  itemId: string
  selections: Selections
  staffId: string | null
  slot: { start: string } | null
  onPick: (s: { start: string; staffIds: string[] }) => void
}) {
  const { m, locale } = useTranslation()
  const b = m.book
  const [windowStart, setWindowStart] = useState(initialDate && initialDate > data.today ? initialDate : data.today)
  const [loaded, setLoaded] = useState<{ key: string; days: DayAvailability[]; failed: boolean } | null>(null)
  const [date, setDate] = useState<string | null>(initialDate)
  const autoAdvance = useRef(initialDate ? 8 : 0)
  const windowEnd = addDays(windowStart, WEEK - 1) > data.lastDay ? data.lastDay : addDays(windowStart, WEEK - 1)
  const query = useMemo(
    () => ({ businessId: data.businessId, itemId, selections, staffId, from: windowStart, to: windowEnd }),
    [data.businessId, itemId, selections, staffId, windowStart, windowEnd],
  )
  const queryKey = JSON.stringify(query)

  useEffect(() => {
    let cancelled = false
    void getAvailability(query).then((res) => {
      if (cancelled) return
      if (!res.ok) return setLoaded({ key: queryKey, days: [], failed: true })
      const found = res.data.days
      // The first visit skips ahead past empty weeks, up to the booking horizon
      if (!found.some((d) => d.times.length) && query.to < data.lastDay && autoAdvance.current < 8) {
        autoAdvance.current++
        setWindowStart(addDays(query.to, 1))
        return
      }
      autoAdvance.current = 8
      setLoaded({ key: queryKey, days: found, failed: false })
      setDate((current) => (current && found.some((d) => d.date === current && d.times.length) ? current : found.find((d) => d.times.length)?.date ?? null))
    })
    return () => {
      cancelled = true
    }
  }, [query, queryKey, data.lastDay])

  const days = loaded?.key === queryKey ? loaded.days : null
  const failed = loaded?.key === queryKey && loaded.failed
  const day = days?.find((d) => d.date === date) ?? null
  const anyTimes = days?.some((d) => d.times.length) ?? false

  return (
    <div>
      <StepTitle hint={fmt(b.timezoneNote, { tz: data.timezone.replace(/_/g, ' ') })}>{b.chooseTime}</StepTitle>
      <div className="flex items-center justify-between gap-2">
        <button type="button" aria-label={b.earlier} disabled={windowStart <= data.today} onClick={() => setWindowStart(addDays(windowStart, -WEEK) < data.today ? data.today : addDays(windowStart, -WEEK))} className="rounded-full p-2 text-site-text hover:bg-site-surface disabled:opacity-30">
          <Icon name="chevronLeft" className="h-5 w-5" />
        </button>
        <div className="grid flex-1 grid-cols-7 gap-1.5">
          {Array.from({ length: WEEK }, (_, i) => addDays(windowStart, i)).map((d) => {
            const info = days?.find((x) => x.date === d)
            const open = !!info?.times.length
            const chip = dayChip(d, locale)
            return (
              <button
                key={d}
                type="button"
                disabled={!open}
                onClick={() => setDate(d)}
                aria-pressed={date === d}
                className={cx(
                  'flex flex-col items-center rounded-xl border px-1 py-2 text-xs transition disabled:cursor-not-allowed disabled:opacity-35',
                  date === d ? 'border-brand bg-brand text-brand-contrast' : 'border-site-border bg-site-bg hover:border-brand',
                  d > data.lastDay && 'invisible',
                )}
              >
                <span className="uppercase">{chip.weekday}</span>
                <span className="text-lg font-semibold leading-tight">{chip.day}</span>
                <span className="opacity-80">{chip.month}</span>
              </button>
            )
          })}
        </div>
        <button type="button" aria-label={b.later} disabled={windowEnd >= data.lastDay} onClick={() => setWindowStart(addDays(windowEnd, 1))} className="rounded-full p-2 text-site-text hover:bg-site-surface disabled:opacity-30">
          <Icon name="chevronRight" className="h-5 w-5" />
        </button>
      </div>

      <div className="mt-6" aria-live="polite">
        {days === null ? (
          <p className="flex items-center gap-2 text-sm text-site-muted"><Spinner className="h-4 w-4" />{b.loadingTimes}</p>
        ) : failed ? (
          <p className="text-sm text-site-muted">{m.errors.unknown}</p>
        ) : !anyTimes ? (
          <p className="text-sm text-site-muted">{windowEnd >= data.lastDay ? b.noDays : b.noTimes}</p>
        ) : day && day.times.length ? (
          <div className="grid grid-cols-3 gap-2 sm:grid-cols-4">
            {day.times.map((t) => (
              <button
                key={t.start}
                type="button"
                onClick={() => onPick(t)}
                aria-pressed={slot?.start === t.start}
                className={cx(
                  'rounded-xl border px-2 py-2.5 text-sm font-semibold transition',
                  slot?.start === t.start ? 'border-brand bg-brand text-brand-contrast' : 'border-site-border bg-site-bg hover:border-brand',
                )}
              >
                {formatTime(t.start, data.timezone, locale)}
              </button>
            ))}
          </div>
        ) : (
          <p className="text-sm text-site-muted">{b.noTimes}</p>
        )}
      </div>
    </div>
  )
}

function DepositStep({ plan, settings, businessName }: { plan: NonNullable<ReturnType<typeof planBooking> & { ok: true }>['plan']; settings: BookingSettings; businessName: string }) {
  const { m, locale } = useTranslation()
  const b = m.book
  const balance = plan.pricing.totalCents - plan.deposit.cents
  return (
    <div>
      <StepTitle>{b.depositTitle}</StepTitle>
      <div className="rounded-xl border border-site-border bg-site-surface p-5">
        <p className="text-lg font-semibold">{fmt(b.depositDue, { amount: formatMoney(plan.deposit.cents, locale) })}</p>
        {plan.deposit.collection === 'manual' && (
          <>
            <p className="mt-2 text-sm text-site-muted">{b.depositManual}</p>
            <ul className="mt-4 space-y-2">
              {plan.deposit.methods.map((method) => (
                <li key={method} className="rounded-xl border border-site-border bg-site-bg px-4 py-3 text-sm">
                  <span className="font-semibold">{METHOD_LABELS[method]}</span>
                  {settings.payments[method].handle && <span className="ml-2 font-mono">{settings.payments[method].handle}</span>}
                  {settings.payments[method].instructions && <span className="mt-1 block text-site-muted">{settings.payments[method].instructions}</span>}
                </li>
              ))}
            </ul>
          </>
        )}
        {plan.deposit.collection === 'later' && <p className="mt-2 text-sm text-site-muted">{fmt(b.depositLater, { business: businessName })}</p>}
        {balance > 0 && <p className="mt-4 text-sm">{fmt(b.depositBalance, { amount: formatMoney(balance, locale) })}</p>}
      </div>
    </div>
  )
}

function Summary({ item, line, provider, slot, timezone, plan }: {
  item: CatalogItem | null
  line: ReturnType<typeof priceLine> | null
  provider: PublicProvider | null
  slot: { start: string } | null
  timezone: string
  plan: NonNullable<ReturnType<typeof planBooking> & { ok: true }>['plan'] | null
}) {
  const { m, locale } = useTranslation()
  const b = m.book
  if (!item || !line) return <p className="text-sm text-site-muted">{b.chooseService}</p>
  const estimate = plan?.pricing.isEstimate ?? item.priceType !== 'fixed'
  return (
    <div className="text-sm">
      <p className="text-xs font-semibold uppercase tracking-wider text-site-muted">{b.summary}</p>
      <p className="mt-2 text-base font-semibold">{item.name}</p>
      {line.options.length > 0 && <p className="text-site-muted">{line.options.map((o) => o.label).join(', ')}</p>}
      <p className="text-site-muted">{fmt(b.minutes, { n: line.durationMin })}</p>
      {provider && <p className="mt-2">{fmt(b.with, { name: provider.name })}</p>}
      {slot && <p className="mt-2 font-medium">{new Intl.DateTimeFormat(locale, { timeZone: timezone, weekday: 'long', month: 'long', day: 'numeric', hour: 'numeric', minute: '2-digit' }).format(new Date(slot.start))}</p>}
      <div className="mt-4 flex justify-between border-t border-site-border pt-3 font-semibold">
        <span>{estimate ? b.estimate : b.total}</span>
        <span>{formatMoney(line.lineTotalCents, locale)}</span>
      </div>
      {plan && plan.deposit.cents > 0 && (
        <div className="mt-1 flex justify-between text-site-muted">
          <span>{b.deposit}</span>
          <span>{formatMoney(plan.deposit.cents, locale)}</span>
        </div>
      )}
    </div>
  )
}
