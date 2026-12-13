import 'server-only'
import { cache } from 'react'
import { redirect } from 'next/navigation'
import type { User } from '@supabase/supabase-js'
import { createClient } from '@/lib/supabase/server'

/** The signed-in user, verified with Supabase Auth. Deduplicated per request. */
export const getUser = cache(async (): Promise<User | null> => {
  const supabase = await createClient()
  const { data } = await supabase.auth.getUser()
  return data.user ?? null
})

/** The signed-in user, or a redirect to sign-in that comes back to `next`. */
export async function requireUser(next = '/'): Promise<User> {
  const user = await getUser()
  if (!user) redirect(`/login?next=${encodeURIComponent(next)}`)
  return user
}
