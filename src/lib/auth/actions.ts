'use server'

import { z } from 'zod'
import { redirect } from 'next/navigation'
import { headers } from 'next/headers'
import { createClient } from '@/lib/supabase/server'
import { ActionError, parseInput, runAction } from '@/lib/actions'
import { safeNextPath } from '@/lib/routing'

const emailSchema = z.object({ email: z.string().trim().toLowerCase().email(), next: z.string().default('/') })


async function origin(): Promise<string> {
  const h = await headers()
  const host = h.get('x-forwarded-host') ?? h.get('host')
  const proto = h.get('x-forwarded-proto') ?? (host?.includes('localhost') ? 'http' : 'https')
  return `${proto}://${host}`
}

/** Owner sign-in: emails a magic link plus a 6-digit code (supabase/templates/magic_link.html). */
export async function sendSignInEmail(input: unknown) {
  return runAction(async () => {
    const { email, next } = parseInput(emailSchema, input)
    const supabase = await createClient()
    const { error } = await supabase.auth.signInWithOtp({
      email,
      options: { emailRedirectTo: `${await origin()}/auth/callback?next=${encodeURIComponent(safeNextPath(next))}` },
    })
    if (error) throw new ActionError(error.status === 429 ? 'rate_limited' : 'unknown', error.message)
    return null
  })
}

const codeSchema = z.object({
  email: z.string().trim().toLowerCase().email(),
  token: z.string().trim().regex(/^\d{6}$/),
  next: z.string().default('/'),
})

export async function verifySignInCode(input: unknown) {
  return runAction(async () => {
    const { email, token, next } = parseInput(codeSchema, input)
    const supabase = await createClient()
    const { error } = await supabase.auth.verifyOtp({ email, token, type: 'email' })
    if (error) throw new ActionError(error.status === 429 ? 'rate_limited' : 'otp_invalid', error.message)
    return { next: safeNextPath(next) }
  })
}

export async function signInWithGoogle(next = '/') {
  const supabase = await createClient()
  const { data, error } = await supabase.auth.signInWithOAuth({
    provider: 'google',
    options: { redirectTo: `${await origin()}/auth/callback?next=${encodeURIComponent(safeNextPath(next))}` },
  })
  if (error || !data.url) redirect(`/login?error=oauth`)
  redirect(data.url)
}

/**
 * Signs out, then goes to `to`: a same-site path, or the dashboard's /login. Used directly as a
 * form action (the FormData argument is ignored) or bound, e.g. `signOut.bind(null, '/ops/login')`.
 */
export async function signOut(to?: unknown) {
  const supabase = await createClient()
  await supabase.auth.signOut()
  redirect(typeof to === 'string' ? safeNextPath(to) : '/login')
}
