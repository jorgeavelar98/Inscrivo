import { type NextRequest } from 'next/server'
import { checkOperatorCookie } from '@/lib/operator-auth'

/**
 * The start of every operator write route: checks the operator cookie and reads the JSON body.
 * On failure `error` is the response to return (401 or 400); otherwise `body` is the parsed object.
 *
 *   const request = await readOperatorJson(req)
 *   if ('error' in request) return request.error
 */
export async function readOperatorJson(
  request: NextRequest,
): Promise<{ body: Record<string, unknown> } | { error: Response }> {
  if (!(await checkOperatorCookie())) {
    return { error: Response.json({ error: 'Unauthorized' }, { status: 401 }) }
  }
  try {
    const body: unknown = await request.json()
    if (body === null || typeof body !== 'object' || Array.isArray(body)) throw new Error('not an object')
    return { body: body as Record<string, unknown> }
  } catch {
    return { error: Response.json({ error: 'invalid JSON' }, { status: 400 }) }
  }
}
