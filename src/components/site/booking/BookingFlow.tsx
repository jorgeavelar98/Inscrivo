'use client'

import { useCallback, useMemo, useRef, useState } from 'react'
import { useRouter } from 'next/navigation'
import { useTranslation } from '@/lib/i18n/provider'
import { fmt } from '@/lib/i18n/locale'
import { formatMoney } from '@/lib/money'
import { localDateOf } from '@/lib/time'
import { planBooking, type DepositChoice } from '@/lib/booking/plan'
import { priceLine, validateSelections, type Selections } from '@/lib/booking/pricing'
import type { AnswerProblem } from '@/lib/booking/intake'
import type { BookingSettings } from '@/lib/booking/settings'
import type { BookingFlowData, PublicProvider } from '@/lib/booking/public'
import { getAvailability, submitBooking, type BookingResult } from '@/lib/booking/flow-actions'
import { durationLabel, priceLabel } from '@/lib/catalog/present'
import { mediaUrl } from '@/lib/media'
import type { CatalogItem } from '@/lib/catalog/schema'
import { cx } from '@/components/ui/cx'
import { Icon } from '@/components/ui/Icon'
import { StepProgress } from '@/components/ui/StepProgress'
import { Spinner } from '@/components/ui/Spinner'
import { SiteAlert, siteButtonClasses } from '../primitives'
import { DetailsStep, type Booker } from './DetailsStep'
import { ExtrasStep } from './ExtrasStep'
import { draftFiles, draftProblems, forgetFiles, toAnswerInputs, uploadDrafts, type AnswerDrafts } from './intake-files'
import { BookingDone } from './BookingDone'
import { TimePicker, type LoadTimes } from './TimePicker'
import { ChoiceCard as Card, DepositStep, OptionGroupsPicker, StepTitle } from './parts'
import { goToCheckout, shownCollection } from './shared'

type StepId = 'service' | 'addOns' | 'provider' | 'time' | 'details' | 'extras' | 'deposit'

/**
 * The /book flow on a tenant site, mobile first: service → options → who → time → details (with
 * the emailed code) → questions and policies → deposit → done. Steps that don't apply are skipped
 * (a solo business never sees "who"). Every price and time shown here is recomputed on the server
 * before the booking is created.
 */
export function BookingFlow({ data }: { data: BookingFlowData }) {
  const { m, locale } = useTranslation()
  const router = useRouter()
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
  const [answers, setAnswers] = useState<AnswerDrafts>({})
  const [accepted, setAccepted] = useState(false)
  // A deep link (/book/<service>) starts right after the service step
  const [stepId, setStepId] = useState<StepId>(() => (data.initialItemId ? stepAfterService(data, data.initialItemId) : 'service'))
  const [showErrors, setShowErrors] = useState(false)
  const [submitting, setSubmitting] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [result, setResult] = useState<BookingResult | null>(null)
  const [depositChoice, setDepositChoice] = useState<DepositChoice | null>(null)
  const topRef = useRef<HTMLDivElement>(null)

  const item = data.items.find((i) => i.id === itemId) ?? null
  const providers = item ? data.providers[item.id] ?? [] : []
  const askProvider = providers.length > 1
  const provider = askProvider ? providers.find((p) => p.id === staffId) ?? null : providers[0] ?? null
  const hasExtras = !!item && (item.customFields.length > 0 || settings.policies.length > 0)

  const planned = item ? planBooking({ item, selections, provider, settings, cardAvailable: data.cardAvailable, choice: depositChoice }) : null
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
  const answerProblems: Record<string, AnswerProblem> = item ? draftProblems(item.customFields, answers) : {}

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
        if (Object.keys(answerProblems).length) return b.selectionProblem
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
    // Picked files upload now: the customer is verified by this step
    const uploaded = await uploadDrafts(data.businessId, { answers })
    setAnswers(uploaded.answers.answers)
    if (!uploaded.ok) {
      setSubmitting(false)
      if (uploaded.error === 'unauthenticated') {
        setBooker(null)
        setStepId('details')
        setError(b.verifyFirst)
      } else setError(b.uploadFailed)
      return
    }
    const res = await submitBooking({
      businessId: data.businessId,
      itemId: item.id,
      selections,
      staffId: askProvider ? staffId : null,
      start: slot.start,
      name: name.trim(),
      phone: phone.trim() || null,
      notes: notes.trim() || null,
      answers: toAnswerInputs(uploaded.answers.answers),
      acceptPolicies: accepted,
      collection: shownCollection(plan),
    })
    // A card deposit is paid next, on Stripe; the time is held meanwhile
    if (res.ok && res.data.checkoutUrl) {
      forgetFiles(draftFiles(answers))
      goToCheckout(res.data.checkoutUrl, res.data.manageToken)
      return
    }
    setSubmitting(false)
    if (res.ok) {
      forgetFiles(draftFiles(answers))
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
    if (res.error === 'payment_changed') {
      // How deposits are paid changed since the page loaded (cards turned off, say): the current
      // ways from the server, for the customer to check before booking
      router.refresh()
      setDepositChoice(null)
      setStepId('deposit')
      setError(m.errors.payment_changed)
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
              fields={item.customFields}
              answers={answers}
              setAnswer={(id, v) => {
                // Files removed from an answer aren't needed any more
                const prev = answers[id]
                if (Array.isArray(prev) && Array.isArray(v)) forgetFiles(prev.filter((f) => !v.some((x) => x.id === f.id)))
                setAnswers((a) => ({ ...a, [id]: v }))
              }}
              problems={showErrors ? answerProblems : {}}
              policies={settings.policies}
              accepted={accepted}
              setAccepted={setAccepted}
            />
          )}
          {stepId === 'deposit' && plan && <DepositStep deposit={plan.deposit} totalCents={plan.pricing.totalCents} settings={settings} businessName={data.businessName} choice={depositChoice} onChoose={setDepositChoice} requested={plan.requiresApproval} />}

          <SiteAlert className="mt-6">{error}</SiteAlert>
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
              {isLast ? (plan?.deposit.collection === 'card' ? b.continueToPay : plan?.status === 'confirmed' ? b.confirm : b.request) : b.next}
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
  const { m } = useTranslation()
  return (
    <div>
      <StepTitle>{fmt(m.book.chooseAddOns, { service: item.name })}</StepTitle>
      <OptionGroupsPicker groups={item.optionGroups} selections={selections} onChange={onChange} showErrors={showErrors} problems={problems} />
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
  const load = useCallback<LoadTimes>(
    (from, to) => getAvailability({ businessId: data.businessId, itemId, selections, staffId, from, to }),
    [data.businessId, itemId, selections, staffId],
  )
  return (
    <TimePicker
      initialDate={initialDate}
      window={data}
      load={load}
      queryKey={JSON.stringify({ itemId, selections, staffId })}
      slot={slot}
      onPick={onPick}
    />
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
