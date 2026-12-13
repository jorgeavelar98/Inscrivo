import { createServerClient } from '@supabase/ssr'
import { type NextRequest, type NextResponse } from 'next/server'

/**
 * Refreshes the visitor's Supabase session inside the proxy, writing any renewed auth cookies to
 * both the forwarded request and the response. `makeResponse` builds the response the proxy wants
 * to send (a rewrite or a pass-through); it is called again if cookies change, so the rebuilt
 * response carries the updated request cookies.
 */
export async function refreshSession(
  request: NextRequest,
  makeResponse: () => NextResponse,
): Promise<NextResponse> {
  let response = makeResponse()
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL
  const key = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY
  if (!url || !key) return response

  const supabase = createServerClient(url, key, {
    cookies: {
      getAll: () => request.cookies.getAll(),
      setAll(cookiesToSet, headers) {
        cookiesToSet.forEach(({ name, value }) => request.cookies.set(name, value))
        response = makeResponse()
        cookiesToSet.forEach(({ name, value, options }) => response.cookies.set(name, value, options))
        Object.entries(headers ?? {}).forEach(([k, v]) => response.headers.set(k, v))
      },
    },
  })

  // Validates (and if needed refreshes) the session. Don't put code between client creation and this.
  await supabase.auth.getClaims()
  return response
}
