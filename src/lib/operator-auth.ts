import 'server-only'
import { cache } from 'react'
import { forbidden, redirect } from 'next/navigation'
import { getUser } from '@/lib/auth/session'
import { env } from '@/lib/env'
import { operatorAccess, opsLoginUrl, parseOperatorEmails, type OperatorAccess } from '@/lib/operator-access'

/**
 * The operator console's gate: a Supabase session (verified with getUser(), never getSession())
 * whose confirmed email is in OPERATOR_EMAILS. Sessions are per host, so operators sign in at
 * /ops/login on the host that serves /ops. Deduplicated per request.
 */
export const getOperatorAccess = cache(async (): Promise<OperatorAccess> => {
  return operatorAccess(await getUser(), parseOperatorEmails(env.operatorEmails()))
})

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
