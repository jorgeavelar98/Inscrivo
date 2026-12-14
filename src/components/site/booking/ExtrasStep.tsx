'use client'

import { useState } from 'react'
import { useTranslation } from '@/lib/i18n/provider'
import { createIntakeUpload } from '@/lib/booking/flow-actions'
import type { AnswerProblem } from '@/lib/booking/intake'
import type { Policy } from '@/lib/booking/settings'
import type { CustomField } from '@/lib/catalog/schema'
import { createClient } from '@/lib/supabase/browser'
import { cx } from '@/components/ui/cx'
import { Icon } from '@/components/ui/Icon'
import { Spinner } from '@/components/ui/Spinner'
import { fieldClasses } from './shared'

const INTAKE_ACCEPT = 'image/jpeg,image/png,image/webp,image/heic,application/pdf'
const INTAKE_MAX_BYTES = 10 * 1024 * 1024

/** A file answer: a signed one-time upload into the business's private intake folder. */
function FileAnswer({ businessId, field, value, onChange }: { businessId: string; field: CustomField; value: string; onChange: (v: string) => void }) {
  const { m } = useTranslation()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  async function upload(file: File) {
    setError(null)
    if (!INTAKE_ACCEPT.split(',').includes(file.type) || file.size > INTAKE_MAX_BYTES) return setError(m.errors.invalid)
    setBusy(true)
    try {
      const signed = await createIntakeUpload({ businessId, contentType: file.type, size: file.size })
      if (!signed.ok) return setError(m.errors[signed.error])
      const { error: uploadError } = await createClient().storage.from('booking-uploads').uploadToSignedUrl(signed.data.path, signed.data.token, file, { contentType: file.type })
      if (uploadError) return setError(m.errors.unknown)
      onChange(signed.data.path)
    } finally {
      setBusy(false)
    }
  }

  if (value) {
    return (
      <p className="flex items-center gap-3 rounded-xl border border-site-border bg-site-bg px-4 py-3 text-sm">
        <Icon name="check" className="h-4 w-4 text-brand" />
        <span className="flex-1">{m.book.fileUploaded}</span>
        <button type="button" onClick={() => onChange('')} className="font-semibold text-brand">{m.book.removeFile}</button>
      </p>
    )
  }
  return (
    <div>
      <label className={cx('flex cursor-pointer items-center justify-center gap-2 rounded-xl border-2 border-dashed border-site-border bg-site-bg px-4 py-5 text-sm font-semibold hover:border-brand', busy && 'pointer-events-none opacity-60')}>
        {busy ? <Spinner className="h-4 w-4" /> : <Icon name="upload" className="h-4 w-4" />}
        {busy ? m.book.uploading : m.book.upload}
        <input
          type="file"
          accept={INTAKE_ACCEPT}
          className="sr-only"
          aria-label={field.label}
          onChange={(e) => {
            const file = e.target.files?.[0]
            e.target.value = ''
            if (file) void upload(file)
          }}
        />
      </label>
      {error && <p className="mt-1.5 text-sm font-medium text-brand">{error}</p>}
    </div>
  )
}

/** An item's questions (custom fields); file answers upload as soon as they're chosen (verified customers only). */
export function QuestionFields({ businessId, fields, answers, setAnswer, problems, idPrefix = 'answer' }: {
  businessId: string
  fields: CustomField[]
  answers: Record<string, string>
  setAnswer: (id: string, value: string) => void
  problems: Record<string, AnswerProblem>
  /** Keeps input ids unique when several items' questions share a page */
  idPrefix?: string
}) {
  const { m } = useTranslation()
  const b = m.book
  return (
    <div className="space-y-5">
      {fields.map((f) => {
        const id = `${idPrefix}-${f.id}`
        const problem = problems[f.id]
        return (
          <div key={f.id}>
            <label htmlFor={f.type === 'file_upload' ? undefined : id} className="mb-1.5 block text-sm font-semibold">
              {f.label}
              {!f.required && <span className="ml-1.5 font-normal text-site-muted">({b.optional.toLowerCase()})</span>}
            </label>
            {f.helpText && <p className="mb-2 text-sm text-site-muted">{f.helpText}</p>}
            {f.type === 'file_upload' ? (
              <FileAnswer businessId={businessId} field={f} value={answers[f.id] ?? ''} onChange={(v) => setAnswer(f.id, v)} />
            ) : f.type === 'textarea' ? (
              <textarea id={id} rows={4} value={answers[f.id] ?? ''} placeholder={f.placeholder ?? undefined} maxLength={f.maxLength ?? 2000} onChange={(e) => setAnswer(f.id, e.target.value)} className={fieldClasses} />
            ) : (
              <input id={id} value={answers[f.id] ?? ''} placeholder={f.placeholder ?? undefined} maxLength={f.maxLength ?? 200} onChange={(e) => setAnswer(f.id, e.target.value)} className={fieldClasses} />
            )}
            {problem && <p className="mt-1.5 text-sm font-medium text-brand">{b.answerProblems[problem]}</p>}
          </div>
        )
      })}
    </div>
  )
}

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
            <p className="font-semibold">{p.title}</p>
            <p className="mt-1 whitespace-pre-line text-sm text-site-muted">{p.body}</p>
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
export function ExtrasStep({ businessId, fields, answers, setAnswer, problems, policies, accepted, setAccepted }: {
  businessId: string
  fields: CustomField[]
  answers: Record<string, string>
  setAnswer: (id: string, value: string) => void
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
          <QuestionFields businessId={businessId} fields={fields} answers={answers} setAnswer={setAnswer} problems={problems} />
        </section>
      )}
      {policies.length > 0 && <PoliciesAgree policies={policies} accepted={accepted} setAccepted={setAccepted} />}
    </div>
  )
}
