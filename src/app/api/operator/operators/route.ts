import { type NextRequest } from 'next/server'
import { readOperatorJson } from '@/lib/operator-api'
import { getOperatorAccess } from '@/lib/operator-auth'
import { changeOperator } from '@/lib/platform/operators'

/** Adds or removes an operator: `{ action: 'add' | 'remove', email }`, by a permanent operator only (src/lib/platform/operators.ts). */
export async function POST(request: NextRequest) {
  const parsed = await readOperatorJson(request)
  if ('error' in parsed) return parsed.error
  const access = await getOperatorAccess()
  if (access.status !== 'operator') return Response.json({ error: 'Forbidden' }, { status: 403 })
  const { action, email } = parsed.body
  if (action !== 'add' && action !== 'remove') return Response.json({ error: 'action must be add or remove' }, { status: 400 })
  const result = await changeOperator(action, email, access)
  return result.ok ? Response.json({ ok: true }) : Response.json({ error: result.error }, { status: result.status })
}
