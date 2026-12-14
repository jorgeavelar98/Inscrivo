'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import { useTranslation } from '@/lib/i18n/provider'
import { fmt } from '@/lib/i18n/locale'
import { formatMoney } from '@/lib/money'
import { priceLine, quantityProblem, validateSelections, type Selections } from '@/lib/booking/pricing'
import { snapQuantity } from '@/lib/booking/order'
import { mediaUrl } from '@/lib/media'
import type { CatalogItem } from '@/lib/catalog/schema'
import { Icon } from '@/components/ui/Icon'
import { cx } from '@/components/ui/cx'
import { siteButtonClasses } from '../primitives'
import { OptionGroupsPicker } from '../booking/parts'
import { fieldClasses } from '../booking/shared'
import { QuestionFields } from '../booking/questions'
import { draftFiles, draftProblems, forgetFiles, type AnswerDrafts } from '../booking/intake-files'

export interface SheetValue {
  quantity: number
  selections: Selections
  notes: string
  answers: AnswerDrafts
}

/**
 * One menu item, as a bottom sheet on phones and a dialog on larger screens: options, quantity
 * within the item's limits (min, max, sets of N), the item's questions (a cake's design, photo
 * references) and a note. Picked photos stay in the browser until the order is placed.
 */
export function ItemSheet({ item, initial, initialErrors = false, filesLost = false, onSave, onClose }: {
  item: CatalogItem
  initial: SheetValue | null
  /** Opened because the server refused an answer: show the problems right away */
  initialErrors?: boolean
  /** The line's picked photos were lost in a page reload */
  filesLost?: boolean
  onSave: (v: SheetValue) => void
  onClose: () => void
}) {
  const { m, locale } = useTranslation()
  const o = m.order
  const c = item.quantityConstraints
  const [quantity, setQuantity] = useState(initial?.quantity ?? c.min)
  const [selections, setSelections] = useState<Selections>(initial?.selections ?? {})
  const [notes, setNotes] = useState(initial?.notes ?? '')
  const [answers, setAnswers] = useState<AnswerDrafts>(initial?.answers ?? {})
  const [showErrors, setShowErrors] = useState(initialErrors)
  const closeRef = useRef<HTMLButtonElement>(null)

  // Files picked here and then dropped (cancel, or removed before saving) are let go of
  const [startFiles] = useState(() => draftFiles(initial?.answers ?? {}))
  const cancel = useCallback(() => {
    const kept = new Set(startFiles.map((f) => f.id))
    forgetFiles(draftFiles(answers).filter((f) => !kept.has(f.id)))
    onClose()
  }, [answers, startFiles, onClose])

  useEffect(() => {
    closeRef.current?.focus()
    const overflow = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    return () => {
      document.body.style.overflow = overflow
    }
  }, [])
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && cancel()
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [cancel])

  const problems = validateSelections(item.optionGroups, selections)
  const qtyProblem = quantityProblem(quantity, c)
  const answerProblems = draftProblems(item.customFields, answers)
  const line = priceLine({ item, selections, quantity })
  const estimate = item.priceType === 'starting_at' || item.priceType === 'quote'
  const price = item.priceType === 'quote' ? m.common.priceOnRequest : estimate ? fmt(m.common.from, { price: formatMoney(line.lineTotalCents, locale) }) : formatMoney(line.lineTotalCents, locale)
  const photo = mediaUrl(item.photos[0]?.path ?? null)
  const rules = [c.min > 1 && fmt(o.qtyMin, { n: c.min }), c.increment > 1 && fmt(o.qtyStep, { n: c.increment }), c.max !== null && fmt(o.qtyMax, { n: c.max })].filter(Boolean).join(' · ')
  const canLess = quantity - c.increment >= c.min
  const canMore = c.max === null || quantity + c.increment <= c.max

  function save() {
    if (problems.length || qtyProblem || Object.keys(answerProblems).length) return setShowErrors(true)
    const kept = new Set(draftFiles(answers).map((f) => f.id))
    forgetFiles(startFiles.filter((f) => !kept.has(f.id)))
    onSave({ quantity, selections, notes, answers })
  }

  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/50 sm:items-center sm:p-6" onClick={cancel}>
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="item-sheet-title"
        onClick={(e) => e.stopPropagation()}
        className="flex max-h-[92vh] w-full max-w-xl flex-col overflow-hidden rounded-t-2xl bg-site-bg text-site-text shadow-xl sm:rounded-2xl"
      >
        <div className="flex items-start justify-between gap-4 border-b border-site-border px-5 py-4">
          <div className="min-w-0">
            <h2 id="item-sheet-title" className="font-heading text-xl font-semibold">{item.name}</h2>
            <p className="mt-0.5 text-sm font-semibold text-brand">{price}</p>
          </div>
          <button ref={closeRef} type="button" onClick={cancel} aria-label={m.common.close} className="rounded-full p-2 hover:bg-site-surface">
            <Icon name="x" className="h-5 w-5" />
          </button>
        </div>
        <div className="flex-1 space-y-7 overflow-y-auto px-5 py-5">
          {/* eslint-disable-next-line @next/next/no-img-element -- owner uploads */}
          {photo && <img src={photo} alt="" className="aspect-[16/9] w-full rounded-xl object-cover" />}
          {item.description && <p className="whitespace-pre-line text-sm text-site-muted">{item.description}</p>}
          {item.optionGroups.length > 0 && (
            <OptionGroupsPicker groups={item.optionGroups} selections={selections} onChange={setSelections} showErrors={showErrors} problems={problems.map((p) => p.groupId)} />
          )}
          <div>
            <p className="font-semibold">{o.quantity}</p>
            {rules && <p className="text-sm text-site-muted">{rules}</p>}
            <div className="mt-3 flex items-center gap-3">
              <button type="button" aria-label={o.decrease} disabled={!canLess} onClick={() => setQuantity(snapQuantity(quantity - c.increment, c))}
                className="flex h-11 w-11 items-center justify-center rounded-full border border-site-border hover:border-brand disabled:opacity-30">
                <Icon name="minus" className="h-4 w-4" />
              </button>
              <input
                type="number"
                inputMode="numeric"
                aria-label={o.quantity}
                min={c.min}
                max={c.max ?? undefined}
                step={c.increment}
                value={quantity}
                onChange={(e) => setQuantity(Math.max(0, Math.round(Number(e.target.value || 0))))}
                onBlur={() => setQuantity(snapQuantity(quantity, c))}
                className={cx(fieldClasses, 'w-24 text-center')}
              />
              <button type="button" aria-label={o.increase} disabled={!canMore} onClick={() => setQuantity(snapQuantity(quantity + c.increment, c))}
                className="flex h-11 w-11 items-center justify-center rounded-full border border-site-border hover:border-brand disabled:opacity-30">
                <Icon name="plus" className="h-4 w-4" />
              </button>
            </div>
            {qtyProblem && (showErrors || quantity !== snapQuantity(quantity, c)) && (
              <p className="mt-1.5 text-sm font-medium text-brand">
                {fmt(o.lineProblems[qtyProblem], { n: qtyProblem === 'too_many' ? c.max ?? 0 : qtyProblem === 'step' ? c.increment : c.min })}
              </p>
            )}
          </div>
          {item.customFields.length > 0 && (
            <section aria-labelledby="item-questions-title">
              <h3 id="item-questions-title" className="font-semibold">{o.questionsTitle}</h3>
              <p className="mb-4 text-sm text-site-muted">{o.questionsHintSheet}</p>
              {filesLost && <p className="mb-4 rounded-xl border border-site-border bg-site-surface px-4 py-3 text-sm font-medium">{o.filesLost}</p>}
              <QuestionFields
                idPrefix={`q-${item.id}`}
                fields={item.customFields}
                answers={answers}
                setAnswer={(id, v) => setAnswers((a) => ({ ...a, [id]: v }))}
                problems={showErrors ? answerProblems : {}}
              />
            </section>
          )}
          <div>
            <label htmlFor="item-note" className="mb-1.5 block font-semibold">{o.lineNote}</label>
            <textarea id="item-note" rows={2} maxLength={500} value={notes} placeholder={o.lineNotePlaceholder} onChange={(e) => setNotes(e.target.value)} className={fieldClasses} />
          </div>
        </div>
        <div className="border-t border-site-border px-5 py-4">
          <button type="button" onClick={save} className={cx(siteButtonClasses('solid', 'lg'), 'w-full')}>
            {fmt(initial ? o.update : o.addToOrder, { price })}
          </button>
        </div>
      </div>
    </div>
  )
}
