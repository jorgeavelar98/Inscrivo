import { type NextRequest } from 'next/server'
import { readOperatorJson } from '@/lib/operator-api'
import { getOperatorAccess } from '@/lib/operator-auth'
import { runOperatorBillingAction } from '@/lib/billing/operator'

/** A billing change for one business from the operator console: `{ slug, action, ...}` (src/lib/billing/operator.ts). */
export async function POST(request: NextRequest) {
  const parsed = await readOperatorJson(request)
  if ('error' in parsed) return parsed.error
  const { slug, ...action } = parsed.body
  if (typeof slug !== 'string' || !slug) return Response.json({ error: 'slug required' }, { status: 400 })
  const access = await getOperatorAccess()
  if (access.status !== 'operator') return Response.json({ error: 'Forbidden' }, { status: 403 })
  const result = await runOperatorBillingAction(slug, action, access.email)
  return result.ok ? Response.json({ ok: true }) : Response.json({ error: result.error }, { status: result.status })
}
