'use client'

/**
 * Answers to an item's questions as the browser holds them before the booking or order is placed.
 *
 * Files a customer picks stay in this tab until submit: only verified customers may upload
 * (createIntakeUpload), and questions can be asked before the email code (the order item sheet).
 * Answers keep a small reference ({ id, name, type, path }) that can live in sessionStorage; the
 * File itself sits in a module-level map, so it survives moving between pages of the same flow.
 */
import { createIntakeUpload } from '@/lib/booking/flow-actions'
import { checkAnswers, isIntakeFile, type AnswerInput, type AnswerProblem } from '@/lib/booking/intake'
import type { ErrorCode } from '@/lib/actions'
import type { CustomField } from '@/lib/catalog/schema'
import { createClient } from '@/lib/supabase/browser'

/** A file picked for a question; `path` is set once it has been uploaded. */
export interface PickedFile {
  id: string
  name: string
  type: string
  path: string | null
}

/** Question id → text, or the files picked for a file question. */
export type AnswerDrafts = Record<string, string | PickedFile[]>

const blobs = new Map<string, File>()
const previews = new Map<string, string>()
let counter = 0

/** Keeps a picked file for later upload; null when its type or size isn't accepted. */
export function pickFile(file: File): PickedFile | null {
  if (!isIntakeFile(file)) return null
  counter += 1
  const id = `${Date.now().toString(36)}-${counter}`
  blobs.set(id, file)
  return { id, name: file.name, type: file.type, path: null }
}

/** An object URL to preview a picked image (null for PDFs and files no longer in memory). */
export function previewUrl(file: PickedFile): string | null {
  if (!file.type.startsWith('image/') || file.type === 'image/heic') return null
  const blob = blobs.get(file.id)
  if (!blob) return null
  let url = previews.get(file.id)
  if (!url) {
    url = URL.createObjectURL(blob)
    previews.set(file.id, url)
  }
  return url
}

/** Lets go of picked files (removed from an answer, or the order was placed). */
export function forgetFiles(files: PickedFile[]) {
  for (const f of files) {
    blobs.delete(f.id)
    const url = previews.get(f.id)
    if (url) URL.revokeObjectURL(url)
    previews.delete(f.id)
  }
}

export function draftFiles(drafts: AnswerDrafts): PickedFile[] {
  return Object.values(drafts).flatMap((v) => (Array.isArray(v) ? v : []))
}

/**
 * After a page reload: drops picked files that were never uploaded (the File is gone) and says
 * whether any were lost, so the customer can be asked to add them again.
 */
export function restoreDrafts(drafts: AnswerDrafts): { drafts: AnswerDrafts; lost: boolean } {
  let lost = false
  const out: AnswerDrafts = {}
  for (const [id, v] of Object.entries(drafts ?? {})) {
    if (!Array.isArray(v)) {
      if (typeof v === 'string') out[id] = v
      continue
    }
    const kept = v.filter((f) => f && (f.path || blobs.has(f.id)))
    if (kept.length < v.length) lost = true
    out[id] = kept
  }
  return { drafts: out, lost }
}

/**
 * The answers as the server takes them: text, and uploaded files' paths. With `pending`, files
 * not uploaded yet count too (by their local id), to check answers before upload (acceptPicked).
 */
export function toAnswerInputs(drafts: AnswerDrafts, { pending = false } = {}): AnswerInput[] {
  return Object.entries(drafts).map(([fieldId, v]) =>
    Array.isArray(v) ? { fieldId, files: v.flatMap((f) => (f.path ? [f.path] : pending ? [f.id] : [])) } : { fieldId, value: v },
  )
}

/** File check for planning in the browser: picked files are fine until upload says otherwise. */
export const acceptPicked = () => true

/** The same rules the server applies (checkAnswers), with picked files counted before upload. */
export function draftProblems(fields: CustomField[], drafts: AnswerDrafts): Record<string, AnswerProblem> {
  return checkAnswers(fields, toAnswerInputs(drafts, { pending: true }), '', acceptPicked).problems
}

async function uploadOne(businessId: string, file: PickedFile): Promise<PickedFile | ErrorCode> {
  if (file.path) return file
  const blob = blobs.get(file.id)
  if (!blob || !isIntakeFile(blob)) return 'invalid'
  const signed = await createIntakeUpload({ businessId, contentType: blob.type, size: blob.size })
  if (!signed.ok) return signed.error
  const { error } = await createClient().storage.from('booking-uploads').uploadToSignedUrl(signed.data.path, signed.data.token, blob, { contentType: blob.type })
  if (error) return 'unknown'
  return { ...file, path: signed.data.path }
}

/**
 * Uploads every picked file that isn't uploaded yet (the customer must be verified by now) and
 * returns the answers with their paths. Already uploaded files are kept, so a retry after a
 * failure only sends what's missing.
 */
export async function uploadDrafts<K extends string>(
  businessId: string,
  answers: Record<K, AnswerDrafts>,
): Promise<{ ok: true; answers: Record<K, AnswerDrafts> } | { ok: false; error: ErrorCode; answers: Record<K, AnswerDrafts> }> {
  const out = { ...answers }
  let failed: ErrorCode | null = null
  for (const key of Object.keys(answers) as K[]) {
    const drafts: AnswerDrafts = { ...answers[key] }
    for (const [fieldId, v] of Object.entries(drafts)) {
      if (!Array.isArray(v)) continue
      const next: PickedFile[] = []
      for (const f of v) {
        const done: PickedFile | ErrorCode = failed ? f : await uploadOne(businessId, f)
        if (typeof done === 'string') {
          failed = done
          next.push(f)
        } else next.push(done)
      }
      drafts[fieldId] = next
    }
    out[key] = drafts
  }
  return failed ? { ok: false, error: failed, answers: out } : { ok: true, answers: out }
}
