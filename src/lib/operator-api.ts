import { type NextRequest } from 'next/server'
import { operatorApiError } from '@/lib/operator-auth'

/**
 * The start of every operator write route: checks the operator session and reads the JSON body.
 * On failure `error` is the response to return (401, 403 or 400); otherwise `body` is the parsed object.
 *
 *   const request = await readOperatorJson(req)
 *   if ('error' in request) return request.error
 */
export async function readOperatorJson(
  request: NextRequest,
): Promise<{ body: Record<string, unknown> } | { error: Response }> {
  const denied = await operatorApiError()
  if (denied) return { error: denied }
  try {
    const body: unknown = await request.json()
    if (body === null || typeof body !== 'object' || Array.isArray(body)) throw new Error('not an object')
    return { body: body as Record<string, unknown> }
  } catch {
    return { error: Response.json({ error: 'invalid JSON' }, { status: 400 }) }
  }
}
