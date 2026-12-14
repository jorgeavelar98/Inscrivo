/**
 * The customer's answers to an item's questions (catalog custom fields) at booking time. Pure and
 * tested (intake.test.ts): the browser shows the same problems the server refuses.
 */
import { z } from 'zod'
import type { CustomField } from '@/lib/catalog/schema'

export const answerInputSchema = z.object({ fieldId: z.string().min(1).max(40), value: z.string().max(5000) })
export const answersInputSchema = z.array(answerInputSchema).max(20)
export type AnswerInput = z.infer<typeof answerInputSchema>

/** Frozen into bookings.answers, so later edits to the questions don't change past bookings. */
export interface AnswerSnapshot {
  fieldId: string
  label: string
  type: CustomField['type']
  value: string
  /** Orders: the cart line (0-based) and item the answer belongs to; absent for appointments */
  line?: number
  itemId?: string | null
}

export type AnswerProblem = 'required' | 'too_long' | 'format' | 'file'

/** Intake files live in the private booking-uploads bucket under <business>/intake/. */
export function intakeFolder(businessId: string): string {
  return `${businessId}/intake/`
}

export function isIntakePath(businessId: string, value: string): boolean {
  return value.startsWith(intakeFolder(businessId)) && !value.includes('..') && /^[\w./-]+$/.test(value)
}

/** Checks answers against the item's questions; unknown fields are ignored, known ones trimmed. */
export function checkAnswers(
  fields: CustomField[],
  answers: AnswerInput[],
  businessId: string,
): { problems: Record<string, AnswerProblem>; snapshot: AnswerSnapshot[] } {
  const given = new Map(answers.map((a) => [a.fieldId, a.value.trim()]))
  const problems: Record<string, AnswerProblem> = {}
  const snapshot: AnswerSnapshot[] = []
  for (const field of fields) {
    const value = given.get(field.id) ?? ''
    if (!value) {
      if (field.required) problems[field.id] = 'required'
      continue
    }
    if (field.type === 'file_upload') {
      if (!isIntakePath(businessId, value)) problems[field.id] = 'file'
    } else {
      const max = field.maxLength ?? (field.type === 'textarea' ? 2000 : 200)
      if (value.length > max) problems[field.id] = 'too_long'
      else if (field.type === 'alphanumeric' && !/^[\p{L}\p{N} ]+$/u.test(value)) problems[field.id] = 'format'
    }
    if (!problems[field.id]) snapshot.push({ fieldId: field.id, label: field.label, type: field.type, value })
  }
  return { problems, snapshot }
}
