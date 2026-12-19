import 'server-only'
import { env } from '@/lib/env'
import { normalizeOperatorEmail, operatorChangeRefusal, parseOperatorEmails, type OperatorAccess, type OperatorChangeRefusal } from '@/lib/operator-access'
import { createAdminClient } from '@/lib/supabase/admin'

/**
 * The operators (/ops → Settings → Operators): the permanent ones from OPERATOR_EMAILS and the
 * ones added from /ops (public.operators). Only a permanent operator adds or removes, never a
 * permanent one (src/lib/operator-access.ts); each change is logged in the same transaction.
 */
export interface OperatorList {
  permanent: string[]
  added: { email: string; addedBy: string | null; addedAt: string }[]
}

/** Every operator. Throws when the table can't be read, so the page never shows a shorter list. */
export async function listOperators(): Promise<OperatorList> {
  const { data, error } = await createAdminClient().from('operators').select('email, added_by, added_at').order('added_at')
  if (error) throw new Error(`operators: ${error.message}`)
  return { permanent: [...parseOperatorEmails(env.operatorEmails())], added: data.map((r) => ({ email: r.email, addedBy: r.added_by, addedAt: r.added_at })) }
}

/** Every operator's address: the permanent ones and the added ones, for whoever needs all of them. */
export async function allOperatorEmails(): Promise<string[]> {
  const list = await listOperators()
  return [...new Set([...list.permanent, ...list.added.map((o) => o.email)])]
}

export type OperatorChangeResult = { ok: true } | { ok: false; error: OperatorChangeRefusal; status: number }

const STATUS: Record<OperatorChangeRefusal, number> = { not_root: 403, invalid_email: 400, permanent: 409, already_operator: 409, not_operator: 404 }

/** Adds or removes an operator as `actor`, read against the list as it is now. */
export async function changeOperator(kind: 'add' | 'remove', rawEmail: unknown, actor: Extract<OperatorAccess, { status: 'operator' }>): Promise<OperatorChangeResult> {
  const list = await listOperators()
  const refusal = operatorChangeRefusal({ kind, email: rawEmail }, actor, new Set(list.permanent), new Set(list.added.map((o) => o.email)))
  if (refusal) return { ok: false, error: refusal, status: STATUS[refusal] }
  const email = normalizeOperatorEmail(rawEmail)!
  const { data, error } = await createAdminClient().rpc(kind === 'add' ? 'add_operator' : 'remove_operator', { p_email: email, p_actor: actor.email })
  if (error) throw new Error(`${kind} operator: ${error.message}`)
  // Someone else got there first: the list already says what was asked
  if (!data) return { ok: false, error: kind === 'add' ? 'already_operator' : 'not_operator', status: kind === 'add' ? 409 : 404 }
  return { ok: true }
}
