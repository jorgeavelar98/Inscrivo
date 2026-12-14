'use client'

import { useRef, useState } from 'react'
import { useTranslation } from '@/lib/i18n/provider'
import { fmt } from '@/lib/i18n/locale'
import { INTAKE_TYPES, type AnswerProblem } from '@/lib/booking/intake'
import type { CustomField } from '@/lib/catalog/schema'
import { cx } from '@/components/ui/cx'
import { Icon } from '@/components/ui/Icon'
import { fieldClasses } from './shared'
import { pickFile, previewUrl, type AnswerDrafts, type PickedFile } from './intake-files'

const ACCEPT = INTAKE_TYPES.join(',')

/**
 * A file question: picked photos show as thumbnails (a file icon for PDFs and HEIC), up to the
 * question's limit. Nothing uploads here; the flow uploads on submit (uploadDrafts) and releases
 * files it no longer needs (forgetFiles).
 */
function FilesAnswer({ field, files, onChange, labelId }: { field: CustomField; files: PickedFile[]; onChange: (files: PickedFile[]) => void; labelId: string }) {
  const { m } = useTranslation()
  const b = m.book
  const input = useRef<HTMLInputElement>(null)
  const [rejected, setRejected] = useState(false)
  const room = field.maxFiles - files.length

  function add(list: FileList | null) {
    const chosen = Array.from(list ?? [])
    const picked = chosen.slice(0, room).flatMap((f) => pickFile(f) ?? [])
    setRejected(picked.length < Math.min(chosen.length, room))
    if (picked.length) onChange([...files, ...picked])
  }

  // The flow that owns the answers lets go of removed files when it keeps the change (an
  // edit that's cancelled still needs them)
  function remove(file: PickedFile) {
    onChange(files.filter((f) => f.id !== file.id))
  }

  return (
    <div>
      <div className={cx('grid gap-2', files.length ? 'grid-cols-3 sm:grid-cols-4' : 'grid-cols-1')}>
        {files.map((f, i) => {
          const url = previewUrl(f)
          return (
            <div key={f.id} className="relative aspect-square overflow-hidden rounded-xl border border-site-border bg-site-surface">
              {url ? (
                // eslint-disable-next-line @next/next/no-img-element -- a local preview (object URL)
                <img src={url} alt={fmt(b.fileN, { n: i + 1 })} className="h-full w-full object-cover" />
              ) : (
                <div className="flex h-full flex-col items-center justify-center gap-1 p-2 text-center">
                  <Icon name={f.type.startsWith('image/') ? 'image' : 'list'} className="h-6 w-6 text-site-muted" />
                  <span className="line-clamp-2 break-all text-xs text-site-muted">{f.name}</span>
                </div>
              )}
              <button
                type="button"
                onClick={() => remove(f)}
                aria-label={`${b.removeFile}: ${f.name}`}
                className="absolute right-1.5 top-1.5 flex h-9 w-9 items-center justify-center rounded-full bg-black/60 text-white hover:bg-black/75"
              >
                <Icon name="x" className="h-4 w-4" />
              </button>
            </div>
          )
        })}
        {room > 0 && (
          <button
            type="button"
            onClick={() => input.current?.click()}
            className={cx(
              'flex items-center justify-center gap-2 rounded-xl border-2 border-dashed border-site-border bg-site-bg text-sm font-semibold hover:border-brand',
              files.length ? 'aspect-square flex-col p-2 text-center' : 'px-4 py-5',
            )}
          >
            <Icon name="upload" className="h-5 w-5" />
            {files.length ? b.addAnother : b.addFile}
          </button>
        )}
      </div>
      <input
        ref={input}
        type="file"
        accept={ACCEPT}
        multiple={room > 1}
        className="sr-only"
        tabIndex={-1}
        aria-labelledby={labelId}
        onChange={(e) => {
          add(e.target.files)
          e.target.value = ''
        }}
      />
      <p className="mt-1.5 text-xs text-site-muted">{field.maxFiles > 1 ? fmt(b.filesLimit, { n: field.maxFiles }) : b.fileTypes}</p>
      {rejected && <p className="mt-1 text-sm font-medium text-brand">{b.fileRejected}</p>}
    </div>
  )
}

/** An item's questions (custom fields): shared by the booking flow and the order item sheet. */
export function QuestionFields({ fields, answers, setAnswer, problems, idPrefix = 'answer' }: {
  fields: CustomField[]
  answers: AnswerDrafts
  setAnswer: (id: string, value: string | PickedFile[]) => void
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
        const labelId = `${id}-label`
        const problem = problems[f.id]
        const value = answers[f.id]
        const text = typeof value === 'string' ? value : ''
        return (
          <div key={f.id}>
            <label id={labelId} htmlFor={f.type === 'file_upload' ? undefined : id} className="mb-1.5 block text-sm font-semibold">
              {f.label}
              {!f.required && <span className="ml-1.5 font-normal text-site-muted">({b.optional.toLowerCase()})</span>}
            </label>
            {f.helpText && <p className="mb-2 text-sm text-site-muted">{f.helpText}</p>}
            {f.type === 'file_upload' ? (
              <FilesAnswer field={f} files={Array.isArray(value) ? value : []} onChange={(v) => setAnswer(f.id, v)} labelId={labelId} />
            ) : f.type === 'textarea' ? (
              <textarea id={id} rows={4} value={text} placeholder={f.placeholder ?? undefined} maxLength={f.maxLength ?? 2000} onChange={(e) => setAnswer(f.id, e.target.value)} className={fieldClasses} />
            ) : (
              <input id={id} value={text} placeholder={f.placeholder ?? undefined} maxLength={f.maxLength ?? 200} onChange={(e) => setAnswer(f.id, e.target.value)} className={fieldClasses} />
            )}
            {problem && <p className="mt-1.5 text-sm font-medium text-brand">{b.answerProblems[problem]}</p>}
          </div>
        )
      })}
    </div>
  )
}
