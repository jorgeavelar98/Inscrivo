/**
 * One result shape for every server action, so forms handle success and failure the same way.
 *
 *   export async function saveThing(input: unknown) {
 *     return runAction(async () => {
 *       const data = parseInput(thingSchema, input)
 *       const { business } = await requireBusinessAccess(data.businessId, 'catalog:write')
 *       ...
 *       return { id }
 *     })
 *   }
 *
 * `error` is a code (see ERROR_CODES); the client translates it with m.errors[code].
 */
import { z } from 'zod'

export const ERROR_CODES = [
  'invalid', 'unauthenticated', 'forbidden', 'not_found', 'conflict', 'changed', 'slug_taken', 'slot_taken',
  'daily_cap', 'window_full', 'price_changed', 'not_available', 'payment_failed', 'rate_limited', 'otp_invalid',
  'outside_window', 'last_owner', 'wrong_account', 'invite_unavailable', 'staff_limit', 'last_staff', 'staff_no_hours',
  'payments_unavailable', 'payment_changed', 'owner_only', 'refund_too_large', 'refund_invalid', 'refund_failed', 'refund_permission', 'hold_ended',
  'domains_unavailable', 'domain_in_use', 'subdomain_failed', 'places_unavailable', 'locked', 'paused', 'not_offered', 'billing_unavailable', 'no_offer', 'already_subscribed', 'unknown',
] as const
export type ErrorCode = (typeof ERROR_CODES)[number]

export type ActionResult<T = null> =
  | { ok: true; data: T }
  | { ok: false; error: ErrorCode; message?: string; fieldErrors?: Record<string, string[]> }

export class ActionError extends Error {
  constructor(
    public code: ErrorCode,
    message?: string,
    public fieldErrors?: Record<string, string[]>,
  ) {
    super(message ?? code)
  }
}

export function parseInput<S extends z.ZodType>(schema: S, input: unknown): z.infer<S> {
  const parsed = schema.safeParse(input)
  if (!parsed.success) {
    const fieldErrors: Record<string, string[]> = {}
    for (const issue of parsed.error.issues) {
      const key = issue.path.join('.') || '_'
      ;(fieldErrors[key] ??= []).push(issue.message)
    }
    throw new ActionError('invalid', 'Some fields need attention', fieldErrors)
  }
  return parsed.data
}

/**
 * The field errors under one input key, re-keyed relative to it: with input `{ item: {...} }`,
 * `item.priceCents` becomes `priceCents`, so a form can look errors up by its own field names.
 */
export function fieldErrorsUnder(fieldErrors: Record<string, string[]> | undefined, prefix: string): Record<string, string[]> {
  const out: Record<string, string[]> = {}
  for (const [key, messages] of Object.entries(fieldErrors ?? {})) {
    if (key === prefix || key.startsWith(`${prefix}.`)) out[key.slice(prefix.length + 1) || '_'] = messages
  }
  return out
}

export async function runAction<T>(fn: () => Promise<T>): Promise<ActionResult<T>> {
  try {
    return { ok: true, data: await fn() }
  } catch (error) {
    if (error instanceof ActionError) return { ok: false, error: error.code, message: error.message, fieldErrors: error.fieldErrors }
    // redirect() and notFound() work by throwing; let Next handle them
    if (error && typeof error === 'object' && 'digest' in error && typeof error.digest === 'string' && /^NEXT_/.test(error.digest)) throw error
    console.error('[action]', error)
    return { ok: false, error: 'unknown' }
  }
}

/**
 * Unwraps a Supabase result: throws when the call failed (unique violations become `conflict`)
 * or returned nothing.
 */
export function check<R extends { data: unknown; error: { code?: string; message: string } | null }>(
  result: R,
  what: string,
): NonNullable<R['data']> {
  if (result.error) {
    if (result.error.code === '23505') throw new ActionError('conflict', `${what}: already exists`)
    throw new Error(`${what}: ${result.error.message}`)
  }
  if (result.data === null || result.data === undefined) throw new ActionError('not_found', `${what}: no data`)
  return result.data as NonNullable<R['data']>
}
