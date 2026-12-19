import { type NextRequest } from 'next/server'
import { readOperatorJson } from '@/lib/operator-api'
import { getOperatorAccess } from '@/lib/operator-auth'
import { updateBusinessOverrides } from '@/lib/businesses/operator-settings'

/** A business's own switches from the operator console: `{ slug, ...patch }` (src/lib/businesses/operator-settings.ts). */
export async function PATCH(request: NextRequest) {
  const parsed = await readOperatorJson(request)
  if ('error' in parsed) return parsed.error
  const { slug, ...patch } = parsed.body
  if (typeof slug !== 'string' || !slug) return Response.json({ error: 'slug required' }, { status: 400 })
  const access = await getOperatorAccess()
  if (access.status !== 'operator') return Response.json({ error: 'Forbidden' }, { status: 403 })
  const result = await updateBusinessOverrides(slug, patch, access.email)
  return result.ok ? Response.json({ ok: true, changes: result.changes }) : Response.json({ error: result.error }, { status: result.status })
}
