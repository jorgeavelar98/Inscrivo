'use client'

import type { DepositChoice } from '@/lib/booking/plan'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useRouter } from 'next/navigation'
import { useTranslation } from '@/lib/i18n/provider'
import { fmt } from '@/lib/i18n/locale'
import { formatMoney } from '@/lib/money'
import { formatTime } from '@/lib/time'
import { planOrder, type OrderProblem } from '@/lib/booking/order'
import { totalLabel } from '@/lib/booking/present'
import type { BookingSettings } from '@/lib/booking/settings'
import type { OrderFlowData } from '@/lib/booking/public'
import { submitOrder, type OrderResult } from '@/lib/booking/order-actions'
import { priceLabel } from '@/lib/catalog/present'
import { mediaUrl } from '@/lib/media'
import type { CatalogItem } from '@/lib/catalog/schema'
import { cx } from '@/components/ui/cx'
import { Icon } from '@/components/ui/Icon'
import { StepProgress } from '@/components/ui/StepProgress'
import { Spinner } from '@/components/ui/Spinner'
import { siteButtonClasses } from '../primitives'
import { DetailsStep, type Booker } from '../booking/DetailsStep'
import { PoliciesAgree } from '../booking/ExtrasStep'
import { acceptPicked, forgetFiles, uploadDrafts } from '../booking/intake-files'
import { ChoiceCard, DepositStep, StepTitle } from '../booking/parts'
import { ItemSheet, type SheetValue } from './ItemSheet'
import { PickupStep, type PickupChoice } from './PickupStep'
import { OrderDone } from './OrderDone'
import { goToCheckout, payChoice } from '../booking/shared'
import { cartFiles, loadCart, newEntryKey, saveCart, toCartLines, type CartEntry } from './cart'

type StepId = 'menu' | 'pickup' | 'details' | 'policies' | 'deposit'

/**
 * The /order flow on a tenant site (pickup preorders), mobile first: menu and cart (each item's
 * options, quantity and questions in its sheet) → pickup day and window → details (with the
 * emailed code) → policies → deposit → done. Picked photos upload when the order is placed.
 * Prices shown here are recomputed on the server, which refuses an order whose total changed.
 */
export function OrderFlow({ data }: { data: OrderFlowData }) {
  const { m, locale } = useTranslation()
  const o = m.order
  const b = m.book
  const router = useRouter()
  const settings = useMemo(() => ({ ...data.settings, notifyOwnerEmail: null }) as BookingSettings, [data.settings])

  const [cart, setCart] = useState<CartEntry[]>([])
  const [cartLoaded, setCartLoaded] = useState(false)
  const [sheet, setSheet] = useState<{ itemId: string; key: string | null; errors?: boolean } | null>(data.initialItemId ? { itemId: data.initialItemId, key: null } : null)
  const [stepId, setStepId] = useState<StepId>('menu')
  const [pickup, setPickup] = useState<PickupChoice | null>(null)
  const [retryDate, setRetryDate] = useState<string | null>(null)
  const [booker, setBooker] = useState<Booker | null>(data.booker ? { channel: data.booker.channel, destination: data.booker.destination } : null)
  const [name, setName] = useState(data.booker?.name ?? '')
  const [phone, setPhone] = useState(data.booker?.phone ?? '')
  const [notes, setNotes] = useState('')
  const [accepted, setAccepted] = useState(false)
  const [showErrors, setShowErrors] = useState(false)
  const [submitting, setSubmitting] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [result, setResult] = useState<OrderResult | null>(null)
  const [depositChoice, setDepositChoice] = useState<DepositChoice | null>(null)
  const topRef = useRef<HTMLDivElement>(null)

  // The cart lives in sessionStorage, read after mount so the server and first client render match
  useEffect(() => {
    const known = new Set(data.items.map((i) => i.id))
    // eslint-disable-next-line react-hooks/set-state-in-effect -- one read of browser storage after hydration
    setCart(loadCart(data.businessId).filter((e) => known.has(e.itemId)))
    setCartLoaded(true)
  }, [data.businessId, data.items])
  useEffect(() => {
    if (cartLoaded) saveCart(data.businessId, cart)
  }, [cart, cartLoaded, data.businessId])

  const itemsById = useMemo(() => new Map(data.items.map((i) => [i.id, i])), [data.items])
  // Picked photos count before they're uploaded; the server checks the uploaded paths
  const planned = cart.length
    ? planOrder({ businessId: data.businessId, items: data.items, cart: toCartLines(cart, { pending: true }), settings, cardAvailable: data.cardAvailable, choice: depositChoice, fileOk: acceptPicked })
    : null
  const plan = planned?.ok ? planned.plan : null
  const problems: OrderProblem[] = planned && !planned.ok ? planned.problems : []
  // Lines to fix in their sheet (options, quantity or answers), shown in the cart
  const brokenLines = new Set(problems.map((p) => p.line))
  const itemIds = useMemo(() => [...new Set(cart.map((e) => e.itemId))], [cart])
  const leadTimeMin = Math.max(settings.preorderLeadTimeMin, ...cart.map((e) => itemsById.get(e.itemId)?.leadTimeMin ?? 0))
  // Rough totals while the cart has problems; the plan's when it doesn't
  const subtotal = plan?.pricing.totalCents ?? 0
  const estimate = plan?.isEstimate ?? cart.some((e) => itemsById.get(e.itemId)?.priceType !== 'fixed')

  const steps: StepId[] = ['menu', 'pickup', 'details']
  if (settings.policies.length) steps.push('policies')
  if (plan && plan.deposit.cents > 0 && !plan.isEstimate) steps.push('deposit')
  const index = Math.max(0, steps.indexOf(stepId))
  const isLast = index === steps.length - 1

  function go(to: StepId) {
    setShowErrors(false)
    setError(null)
    setStepId(to)
    topRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' })
  }

  function stepProblem(id: StepId): string | null {
    switch (id) {
      case 'menu':
        if (!cart.length) return o.cartEmpty
        return brokenLines.size ? o.fixItem : null
      case 'pickup':
        return pickup ? null : o.choosePickup
      case 'details':
        if (!booker) return b.verifyFirst
        return name.trim() ? null : b.nameRequired
      case 'policies':
        return accepted ? null : b.mustAgree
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
    if (!plan || !pickup) return
    setSubmitting(true)
    setError(null)
    // Picked photos upload now: the customer is verified by this step
    const uploaded = await uploadDrafts(data.businessId, Object.fromEntries(cart.map((e) => [e.key, e.answers])))
    const sent = cart.map((e) => ({ ...e, answers: uploaded.answers[e.key] ?? e.answers }))
    setCart(sent)
    if (!uploaded.ok) {
      setSubmitting(false)
      if (uploaded.error === 'unauthenticated') {
        setBooker(null)
        go('details')
        setError(b.verifyFirst)
      } else setError(b.uploadFailed)
      return
    }
    const res = await submitOrder({
      businessId: data.businessId,
      cart: toCartLines(sent),
      windowId: pickup.windowId,
      date: pickup.date,
      expectedTotalCents: plan.pricing.totalCents,
      name: name.trim(),
      phone: phone.trim() || null,
      notes: notes.trim() || null,
      acceptPolicies: accepted,
      choice: payChoice(plan),
    })
    // A card deposit is paid next, on Stripe; the pickup time is held meanwhile
    if (res.ok && res.data.checkoutUrl) {
      forgetFiles(cartFiles(sent))
      saveCart(data.businessId, [])
      goToCheckout(res.data.checkoutUrl, res.data.manageToken)
      return
    }
    setSubmitting(false)
    if (res.ok) {
      forgetFiles(cartFiles(sent))
      setResult(res.data)
      setCart([])
      saveCart(data.businessId, [])
      topRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' })
      return
    }
    const lineErrors = Object.keys(res.fieldErrors ?? {}).filter((k) => k.startsWith('lines.'))
    if (res.error === 'window_full' || (res.error === 'not_available' && !lineErrors.length)) {
      setRetryDate(pickup.date)
      setPickup(null)
      go('pickup')
      setError(res.error === 'window_full' ? o.windowFull : m.errors.not_available)
      return
    }
    if (res.error === 'price_changed' || res.error === 'not_available') {
      // Fresh prices and items from the server; the cart keeps what still exists
      router.refresh()
      go('menu')
      setError(res.error === 'price_changed' ? m.errors.price_changed : o.itemGone)
      return
    }
    if (res.error === 'payment_changed') {
      // How deposits are paid changed since the page loaded (cards turned off, say): the current
      // ways from the server, for the customer to check before ordering
      router.refresh()
      setDepositChoice(null)
      go('deposit')
      setError(m.errors.payment_changed)
      return
    }
    if (res.error === 'unauthenticated') {
      setBooker(null)
      go('details')
      setError(b.verifyFirst)
      return
    }
    if (res.error === 'invalid' && lineErrors.length) {
      go('menu')
      setShowErrors(true)
      setError(b.selectionProblem)
      // An answer the server refused: reopen that item with its problems showing
      const bad = sent[Number(lineErrors.find((k) => k.includes('.answers.'))?.split('.')[1])]
      if (bad) setSheet({ itemId: bad.itemId, key: bad.key, errors: true })
      return
    }
    setError(m.errors[res.error] ?? m.errors.unknown)
  }

  const saveSheet = useCallback((itemId: string, key: string | null, v: SheetValue) => {
    setCart((c) => (key ? c.map((e) => (e.key === key ? { ...e, ...v, filesLost: false } : e)) : [...c, { key: newEntryKey(), itemId, ...v }]))
    setPickup(null)
    setSheet(null)
    setError(null)
  }, [])
  const closeSheet = useCallback(() => setSheet(null), [])

  if (result) {
    return (
      <div ref={topRef} className="mx-auto w-full max-w-2xl px-4 py-10 sm:px-6">
        <OrderDone result={result} timezone={data.timezone} businessName={data.businessName} />
      </div>
    )
  }

  const labels: Record<StepId, string> = {
    menu: o.steps.menu,
    pickup: o.steps.pickup,
    details: o.steps.details,
    policies: o.steps.policies,
    deposit: o.steps.deposit,
  }
  const sheetItem = sheet ? itemsById.get(sheet.itemId) ?? null : null
  const sheetEntry = sheet?.key ? cart.find((e) => e.key === sheet.key) ?? null : null
  // A quote-only cart has no price until the business sets it
  const totalText = cart.length ? totalLabel({ totalCents: subtotal, isEstimate: estimate }, m, locale, { from: true }) : ''
  const count = cart.reduce((n, e) => n + e.quantity, 0)

  const cartPanel = (
    <CartPanel
      cart={cart}
      itemsById={itemsById}
      plan={plan}
      broken={brokenLines}
      showErrors={showErrors}
      pickup={pickup}
      timezone={data.timezone}
      editable={stepId === 'menu'}
      onEdit={(e) => setSheet({ itemId: e.itemId, key: e.key })}
      onRemove={(key) => {
        forgetFiles(cartFiles(cart.filter((e) => e.key === key)))
        setCart((c) => c.filter((e) => e.key !== key))
        setPickup(null)
      }}
    />
  )

  return (
    <div ref={topRef} className="mx-auto w-full max-w-5xl scroll-mt-24 px-4 pb-32 pt-8 sm:px-6 lg:pb-12">
      <h1 className="font-heading text-3xl font-bold md:text-4xl">{o.title}</h1>
      <StepProgress tone="site" className="mt-5" steps={steps.map((s) => labels[s])} current={index} />

      <div className="mt-8 grid gap-8 lg:grid-cols-[minmax(0,1fr)_340px]">
        <div className="min-w-0">
          {stepId === 'menu' && (
            <>
              <MenuStep data={data} cart={cart} onOpen={(id) => setSheet({ itemId: id, key: null })} />
              {cart.length > 0 && <div className="mt-8 rounded-xl border border-site-border bg-site-surface p-5 lg:hidden">{cartPanel}</div>}
            </>
          )}
          {stepId === 'pickup' && (
            <PickupStep
              key={retryDate ?? 'first'}
              data={data}
              itemIds={itemIds}
              leadTimeMin={leadTimeMin}
              initialDate={retryDate}
              choice={pickup}
              onPick={(c) => { setPickup(c); setError(null) }}
            />
          )}
          {stepId === 'details' && (
            <DetailsStep
              businessId={data.businessId}
              note={estimate ? o.whyVerifyEstimate : o.whyVerify}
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
          {stepId === 'policies' && (
            <div className="space-y-10">
              {estimate && <p className="rounded-xl border border-site-border bg-site-surface px-4 py-3 text-sm">{fmt(o.estimateNote, { business: data.businessName })}</p>}
              {settings.policies.length > 0 && <PoliciesAgree policies={settings.policies} accepted={accepted} setAccepted={setAccepted} />}
            </div>
          )}
          {stepId === 'deposit' && plan && (
            <DepositStep deposit={plan.deposit} totalCents={plan.pricing.totalCents} settings={settings} businessName={data.businessName} laterText={fmt(o.depositAfterPrice, { business: data.businessName })} choice={depositChoice} onChoose={setDepositChoice} kind="order" />
          )}

          {error && (
            <p role="alert" className="mt-6 rounded-xl border border-site-border bg-site-surface px-4 py-3 text-sm font-medium">
              {error}
            </p>
          )}
        </div>

        <aside className="hidden lg:block">
          <div className="sticky top-24 rounded-xl border border-site-border bg-site-surface p-5">{cartPanel}</div>
        </aside>
      </div>

      {(stepId !== 'menu' || cart.length > 0) && (
        <div className="fixed inset-x-0 bottom-0 z-30 border-t border-site-border bg-site-bg/95 px-4 py-3 backdrop-blur lg:static lg:mt-8 lg:border-0 lg:bg-transparent lg:p-0 lg:backdrop-blur-none">
          <div className="mx-auto flex max-w-5xl items-center gap-3">
            {stepId !== 'menu' && (
              <button type="button" onClick={() => go(steps[index - 1])} className={siteButtonClasses('outline')} disabled={submitting}>
                {b.back}
              </button>
            )}
            <div className="min-w-0 flex-1 text-sm lg:hidden">
              {cart.length > 0 && (
                <>
                  <p className="truncate font-semibold">{count === 1 ? o.itemCountOne : fmt(o.itemCount, { n: count })}</p>
                  <p className="text-site-muted">{totalText}</p>
                </>
              )}
            </div>
            <button type="button" onClick={next} disabled={submitting} className={cx(siteButtonClasses('solid'), 'lg:ml-auto', submitting && 'opacity-60')}>
              {submitting && <Spinner className="h-4 w-4" />}
              {isLast ? (plan?.deposit.collection === 'card' ? b.continueToPay : plan?.status === 'confirmed' ? o.placeOrder : o.sendOrder) : b.next}
            </button>
          </div>
        </div>
      )}

      {sheetItem && (
        <ItemSheet
          key={sheet?.key ?? sheetItem.id}
          item={sheetItem}
          initial={sheetEntry ? { quantity: sheetEntry.quantity, selections: sheetEntry.selections, notes: sheetEntry.notes, answers: sheetEntry.answers } : null}
          initialErrors={sheet?.errors}
          filesLost={sheetEntry?.filesLost}
          onSave={(v) => saveSheet(sheetItem.id, sheet?.key ?? null, v)}
          onClose={closeSheet}
        />
      )}
    </div>
  )
}

function MenuStep({ data, cart, onOpen }: { data: OrderFlowData; cart: CartEntry[]; onOpen: (itemId: string) => void }) {
  const { m, locale } = useTranslation()
  const groups = useMemo(() => {
    const byCategory = new Map<string | null, CatalogItem[]>()
    for (const item of [...data.items].sort((a, b) => a.sort - b.sort || a.name.localeCompare(b.name))) {
      const key = data.categories.some((c) => c.id === item.categoryId) ? item.categoryId : null
      byCategory.set(key, [...(byCategory.get(key) ?? []), item])
    }
    const ordered = [...data.categories].sort((a, b) => a.sort - b.sort)
    return [...ordered.filter((c) => byCategory.has(c.id)).map((c) => ({ id: c.id, name: c.name, items: byCategory.get(c.id)! })), ...(byCategory.has(null) ? [{ id: 'other', name: null, items: byCategory.get(null)! }] : [])]
  }, [data.items, data.categories])

  return (
    <div>
      <StepTitle>{m.order.chooseItems}</StepTitle>
      {groups.length > 1 && (
        <nav className="-mx-1 mb-6 flex gap-2 overflow-x-auto px-1 pb-1" aria-label={m.order.steps.menu}>
          {groups.map((g) => g.name && (
            <a key={g.id} href={`#cat-${g.id}`} className="shrink-0 rounded-full border border-site-border bg-site-bg px-4 py-1.5 text-sm font-semibold hover:border-brand">{g.name}</a>
          ))}
        </nav>
      )}
      <div className="space-y-8">
        {groups.map((g) => (
          <div key={g.id} id={`cat-${g.id}`} className="scroll-mt-24">
            {g.name && groups.length > 1 && <h3 className="mb-3 text-sm font-semibold uppercase tracking-wider text-site-muted">{g.name}</h3>}
            <div className="grid gap-3">
              {g.items.map((item) => {
                const photo = mediaUrl(item.photos[0]?.path ?? null)
                const inCart = cart.filter((e) => e.itemId === item.id).reduce((n, e) => n + e.quantity, 0)
                return (
                  <ChoiceCard key={item.id} selected={inCart > 0} onClick={() => onOpen(item.id)}>
                    {/* eslint-disable-next-line @next/next/no-img-element -- owner uploads */}
                    {photo && <img src={photo} alt="" className="h-16 w-16 shrink-0 rounded-xl object-cover" />}
                    <span className="min-w-0 flex-1">
                      <span className="block font-semibold">{item.name}</span>
                      {item.description && <span className="mt-0.5 line-clamp-2 block text-sm text-site-muted">{item.description}</span>}
                      <span className="mt-1.5 block text-sm font-semibold text-brand">{priceLabel(item, m, locale)}</span>
                    </span>
                    {inCart > 0 ? (
                      <span className="mt-1 rounded-full bg-brand px-2.5 py-0.5 text-xs font-semibold text-brand-contrast">{inCart}</span>
                    ) : (
                      <span className="mt-1 flex items-center gap-1 text-sm font-semibold text-brand"><Icon name="plus" className="h-4 w-4" />{m.order.add}</span>
                    )}
                  </ChoiceCard>
                )
              })}
            </div>
          </div>
        ))}
      </div>
    </div>
  )
}

function CartPanel({ cart, itemsById, plan, broken, showErrors, pickup, timezone, editable, onEdit, onRemove }: {
  cart: CartEntry[]
  itemsById: Map<string, CatalogItem>
  plan: ReturnType<typeof planOrder> extends infer R ? (R extends { ok: true; plan: infer P } ? P : never) | null : never
  broken: Set<number>
  showErrors: boolean
  pickup: PickupChoice | null
  timezone: string
  editable: boolean
  onEdit: (e: CartEntry) => void
  onRemove: (key: string) => void
}) {
  const { m, locale } = useTranslation()
  const o = m.order
  const b = m.book
  if (!cart.length) return <p className="text-sm text-site-muted">{o.cartEmpty}</p>
  return (
    <div className="text-sm">
      <p className="text-xs font-semibold uppercase tracking-wider text-site-muted">{o.cart}</p>
      <ul className="mt-3 divide-y divide-site-border">
        {cart.map((e, i) => {
          const item = itemsById.get(e.itemId)
          const line = plan?.lines[i]
          const labels = item ? item.optionGroups.flatMap((g) => (e.selections[g.id] ?? []).flatMap((id) => g.options.find((x) => x.id === id)?.label ?? [])) : []
          return (
            <li key={e.key} className="py-3 first:pt-0">
              <div className="flex justify-between gap-3">
                <p className="font-semibold">{e.quantity} × {item?.name ?? '—'}</p>
                {line && line.priceType !== 'quote' && <p className="shrink-0">{formatMoney(line.lineTotalCents, locale)}</p>}
              </div>
              {labels.length > 0 && <p className="text-site-muted">{labels.join(', ')}</p>}
              {e.notes && <p className="text-site-muted italic">“{e.notes}”</p>}
              {item && <AnswerSummary fields={item.customFields} answers={e.answers} />}
              {e.filesLost && <p className="mt-1 font-medium text-brand">{o.filesLostShort}</p>}
              {broken.has(i) && (showErrors || !editable) && <p className="mt-1 font-medium text-brand">{o.fixItem}</p>}
              {editable && (
                <p className="mt-1 flex gap-4">
                  <button type="button" onClick={() => onEdit(e)} className="font-semibold text-brand">{o.edit}</button>
                  <button type="button" onClick={() => onRemove(e.key)} className="font-semibold text-site-muted hover:text-site-text" aria-label={fmt(o.remove, { item: item?.name ?? '' })}>
                    <Icon name="trash" className="h-4 w-4" />
                  </button>
                </p>
              )}
            </li>
          )
        })}
      </ul>
      {pickup && (
        <p className="mt-3 border-t border-site-border pt-3 font-medium">
          {new Intl.DateTimeFormat(locale, { timeZone: timezone, weekday: 'long', month: 'long', day: 'numeric' }).format(new Date(pickup.start))}, {formatTime(pickup.start, timezone, locale)} – {formatTime(pickup.end, timezone, locale)}
        </p>
      )}
      {plan && (
        <>
          <div className="mt-3 flex justify-between border-t border-site-border pt-3 font-semibold">
            <span>{plan.isEstimate ? b.estimate : b.total}</span>
            <span>{totalLabel(plan.pricing, m, locale)}</span>
          </div>
          {plan.deposit.cents > 0 && !plan.isEstimate && (
            <div className="mt-1 flex justify-between text-site-muted">
              <span>{b.deposit}</span>
              <span>{formatMoney(plan.deposit.cents, locale)}</span>
            </div>
          )}
        </>
      )}
    </div>
  )
}

/** A cart line's answers in brief: "Theme: Unicorn, pastel…" and "2 photos". */
function AnswerSummary({ fields, answers }: { fields: CatalogItem['customFields']; answers: CartEntry['answers'] }) {
  const { m } = useTranslation()
  const rows = fields.flatMap((f) => {
    const v = answers[f.id]
    if (Array.isArray(v)) return v.length ? [{ id: f.id, text: `${f.label}: ${v.length === 1 ? m.order.filesOne : fmt(m.order.filesCount, { n: v.length })}` }] : []
    return v?.trim() ? [{ id: f.id, text: `${f.label}: ${v.trim()}` }] : []
  })
  if (!rows.length) return null
  return (
    <ul className="mt-0.5 text-site-muted">
      {rows.map((r) => <li key={r.id} className="line-clamp-2 break-words">{r.text}</li>)}
    </ul>
  )
}
