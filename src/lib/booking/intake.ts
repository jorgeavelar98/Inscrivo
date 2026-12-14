/**
 * The customer's answers to an item's questions (catalog custom fields). Pure and tested
 * (intake.test.ts): the browser (item sheet, booking questions) and the server use the same
 * rules, through fieldProblem.
 */
import { z } from 'zod'
import { MAX_FILES_PER_QUESTION, type CustomField } from '@/lib/catalog/schema'

/** One answer as sent: text in `value`, uploaded files' paths in `files`. */
export const answerInputSchema = z.object({
  fieldId: z.string().min(1).max(40),
  value: z.string().max(5000).optional(),
  files: z.array(z.string().max(300)).max(MAX_FILES_PER_QUESTION).optional(),
})
export const answersInputSchema = z.array(answerInputSchema).max(20)
export type AnswerInput = z.infer<typeof answerInputSchema>

/** Frozen into bookings.answers, so later edits to the questions don't change past bookings. */
export interface AnswerSnapshot {
  fieldId: string
  label: string
  type: CustomField['type']
  /** Text answers; empty for file answers (imported ones keep their one path here) */
  value: string
  /** File answers: storage paths in the private booking-uploads bucket */
  files?: string[]
  /** Orders: the cart line (0-based) and item the answer belongs to; absent for appointments */
  line?: number
  itemId?: string | null
}

/** Files customers may attach: photos and PDFs, up to 10 MB each (checked in the browser and when signing the upload). */
export const INTAKE_TYPES = ['image/jpeg', 'image/png', 'image/webp', 'image/heic', 'application/pdf'] as const
export type IntakeType = (typeof INTAKE_TYPES)[number]
export const INTAKE_MAX_BYTES = 10 * 1024 * 1024

export function isIntakeFile(file: { type: string; size: number }): file is { type: IntakeType; size: number } {
  return (INTAKE_TYPES as readonly string[]).includes(file.type) && file.size > 0 && file.size <= INTAKE_MAX_BYTES
}

export type AnswerProblem = 'required' | 'too_long' | 'format' | 'file' | 'too_many_files'

/** Intake files live in the private booking-uploads bucket under <business>/intake/. */
export function intakeFolder(businessId: string): string {
  return `${businessId}/intake/`
}

export function isIntakePath(businessId: string, value: string): boolean {
  return value.startsWith(intakeFolder(businessId)) && !value.includes('..') && /^[\w./-]+$/.test(value)
}

/** A file answer's paths, whether saved as a list or (Preordy imports) as one path in value. */
export function answerFiles(a: Pick<AnswerSnapshot, 'type' | 'value' | 'files'>): string[] {
  if (a.type !== 'file_upload') return []
  if (a.files?.length) return a.files
  return a.value ? [a.value] : []
}

/** A file reference check; by default, uploaded files in the business's intake folder. */
export type FileCheck = (ref: string) => boolean

function inputFiles(answer: AnswerInput | undefined): string[] {
  if (answer?.files?.length) return answer.files.map((f) => f.trim()).filter(Boolean)
  const single = answer?.value?.trim()
  return single ? [single] : []
}

/**
 * What's wrong with one answer, or null. `fileOk` says whether a file reference is acceptable:
 * the server checks it's in the business's intake folder; the browser, before uploading, accepts
 * any picked file and only checks the count.
 */
export function fieldProblem(field: CustomField, answer: AnswerInput | undefined, fileOk: FileCheck): AnswerProblem | null {
  if (field.type === 'file_upload') {
    const files = inputFiles(answer)
    if (!files.length) return field.required ? 'required' : null
    if (files.length > field.maxFiles) return 'too_many_files'
    return files.every(fileOk) ? null : 'file'
  }
  const value = answer?.value?.trim() ?? ''
  if (!value) return field.required ? 'required' : null
  if (value.length > (field.maxLength ?? (field.type === 'textarea' ? 2000 : 200))) return 'too_long'
  if (field.type === 'alphanumeric' && !/^[\p{L}\p{N} ]+$/u.test(value)) return 'format'
  return null
}

/**
 * Checks answers against the item's questions; unknown fields are ignored, known ones trimmed.
 * `fileOk` replaces the intake-folder check (the browser, before files are uploaded).
 */
export function checkAnswers(
  fields: CustomField[],
  answers: AnswerInput[],
  businessId: string,
  fileOk: FileCheck = (ref) => isIntakePath(businessId, ref),
): { problems: Record<string, AnswerProblem>; snapshot: AnswerSnapshot[] } {
  const given = new Map(answers.map((a) => [a.fieldId, a]))
  const problems: Record<string, AnswerProblem> = {}
  const snapshot: AnswerSnapshot[] = []
  for (const field of fields) {
    const answer = given.get(field.id)
    const problem = fieldProblem(field, answer, fileOk)
    if (problem) {
      problems[field.id] = problem
      continue
    }
    const base = { fieldId: field.id, label: field.label, type: field.type }
    if (field.type === 'file_upload') {
      const files = inputFiles(answer)
      if (files.length) snapshot.push({ ...base, value: '', files })
    } else {
      const value = answer?.value?.trim() ?? ''
      if (value) snapshot.push({ ...base, value })
    }
  }
  return { problems, snapshot }
}
