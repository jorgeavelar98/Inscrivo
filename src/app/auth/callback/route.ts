import { NextResponse, type NextRequest } from 'next/server'
import type { EmailOtpType } from '@supabase/supabase-js'
import { createClient } from '@/lib/supabase/server'
import { safeNextPath } from '@/lib/routing'

/**
 * Where magic links and Google sign-in land, on whichever host started the sign-in (the dashboard
 * or a tenant site). Exchanges the code (PKCE) or token hash for a session cookie, then returns
 * the visitor to `next` on the same host.
 */
export async function GET(request: NextRequest) {
  const url = request.nextUrl
  const next = safeNextPath(url.searchParams.get('next'))
  const supabase = await createClient()

  const code = url.searchParams.get('code')
  const tokenHash = url.searchParams.get('token_hash')
  const type = url.searchParams.get('type') as EmailOtpType | null

  let ok = false
  if (code) ok = !(await supabase.auth.exchangeCodeForSession(code)).error
  else if (tokenHash && type) ok = !(await supabase.auth.verifyOtp({ token_hash: tokenHash, type })).error

  const destination = new URL(ok ? next : `/login?error=link&next=${encodeURIComponent(next)}`, request.url)
  return NextResponse.redirect(destination)
}
