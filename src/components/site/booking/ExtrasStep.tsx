'use client'

import { useTranslation } from '@/lib/i18n/provider'
import type { AnswerProblem } from '@/lib/booking/intake'
import type { Policy } from '@/lib/booking/settings'
import type { CustomField } from '@/lib/catalog/schema'
import type { AnswerDrafts, PickedFile } from './intake-files'
import { QuestionFields } from './questions'

/** The business's policies and the "I agree" box. */
export function PoliciesAgree({ policies, accepted, setAccepted }: { policies: Policy[]; accepted: boolean; setAccepted: (v: boolean) => void }) {
  const { m } = useTranslation()
  const b = m.book
  return (
    <section>
      <h2 className="mb-5 font-heading text-xl font-semibold md:text-2xl">{b.policiesTitle}</h2>
      <div className="space-y-3">
        {policies.map((p) => (
          <div key={p.title} className="rounded-xl border border-site-border bg-site-surface px-4 py-3">
            <p className="font-semibold [overflow-wrap:anywhere]">{p.title}</p>
            <p className="mt-1 whitespace-pre-line text-sm text-site-muted [overflow-wrap:anywhere]">{p.body}</p>
          </div>
        ))}
      </div>
      <label className="mt-5 flex cursor-pointer items-start gap-3 text-sm font-semibold">
        <input type="checkbox" checked={accepted} onChange={(e) => setAccepted(e.target.checked)} className="mt-0.5 h-5 w-5 shrink-0 accent-[var(--brand)]" />
        {b.agree}
      </label>
    </section>
  )
}

/** The item's questions (custom fields) and the business's policies to accept. */
export function ExtrasStep({ fields, answers, setAnswer, problems, policies, accepted, setAccepted }: {
  fields: CustomField[]
  answers: AnswerDrafts
  setAnswer: (id: string, value: string | PickedFile[]) => void
  problems: Record<string, AnswerProblem>
  policies: Policy[]
  accepted: boolean
  setAccepted: (v: boolean) => void
}) {
  const { m } = useTranslation()
  return (
    <div className="space-y-10">
      {fields.length > 0 && (
        <section>
          <h2 className="mb-5 font-heading text-xl font-semibold md:text-2xl">{m.book.intakeTitle}</h2>
          <QuestionFields fields={fields} answers={answers} setAnswer={setAnswer} problems={problems} />
        </section>
      )}
      {policies.length > 0 && <PoliciesAgree policies={policies} accepted={accepted} setAccepted={setAccepted} />}
    </div>
  )
}
