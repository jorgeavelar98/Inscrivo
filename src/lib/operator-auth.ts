import 'server-only'
import { cache } from 'react'
import { forbidden, redirect } from 'next/navigation'
import { getUser } from '@/lib/auth/session'
import { env } from '@/lib/env'
import { operatorAccess, operatorLookupFor, opsLoginUrl, parseOperatorEmails, type OperatorAccess } from '@/lib/operator-access'
import { createAdminClient } from '@/lib/supabase/admin'

/**
 * The operator console's gate: a Supabase session (verified with getUser(), never getSession())
 * whose confirmed email is a permanent operator (OPERATOR_EMAILS) or one added from /ops
 * (public.operators). Read fresh on every request, so a removed operator is out on their next
 * one; deduplicated per request. Sessions are per host, so operators sign in at /ops/login on the
 * host that serves /ops.
 */
export const getOperatorAccess = cache(async (): Promise<OperatorAccess> => {
  const user = await getUser()
  const roots = parseOperatorEmails(env.operatorEmails())
  const lookup = operatorLookupFor(user, roots)
  return operatorAccess(user, roots, lookup ? await addedOperator(lookup) : new Set())
})

/**
 * The address as an added operator, if it is one. A failed read lets nobody in through the table
 * (the permanent operators still get in), and says so in the logs: failing closed is the safe way.
 */
async function addedOperator(email: string): Promise<ReadonlySet<string>> {
  const { data, error } = await createAdminClient().from('operators').select('email').eq('email', email).maybeSingle()
  if (error) {
    console.error('[operators] read failed; only OPERATOR_EMAILS get in', error.message)
    return new Set()
  }
  return new Set(data ? [data.email] : [])
}

export async function isOperator(): Promise<boolean> {
  return (await getOperatorAccess()).status === 'operator'
}

/**
 * For operator pages: returns the operator's email, sends a signed-out visitor to /ops/login
 * (coming back to `path`), and answers 403 to anyone else signed in (src/app/(ops)/ops/forbidden.tsx).
 * Layouts don't re-run on client navigation, so every page calls this itself.
 */
export async function requireOperator(path: string): Promise<string> {
  const access = await getOperatorAccess()
  if (access.status === 'signed_out') redirect(opsLoginUrl(path))
  if (access.status === 'forbidden') forbidden()
  return access.email
}

/** For operator API routes: null when allowed, else the 401 or 403 response to return. */
export async function operatorApiError(): Promise<Response | null> {
  const access = await getOperatorAccess()
  if (access.status === 'signed_out') return Response.json({ error: 'Unauthorized' }, { status: 401 })
  if (access.status === 'forbidden') return Response.json({ error: 'Forbidden' }, { status: 403 })
  return null
}
