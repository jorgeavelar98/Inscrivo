import 'server-only'
import { createServerClient } from '@supabase/ssr'
import { cookies } from 'next/headers'
import type { Database } from '@/lib/db/types'
import { env } from '@/lib/env'

/**
 * Supabase client acting as the signed-in visitor (RLS applies). Use it in server components,
 * server actions and route handlers. Create one per request; never share it.
 */
export async function createClient() {
  const cookieStore = await cookies()
  return createServerClient<Database>(env.supabaseUrl(), env.supabasePublishableKey(), {
    cookies: {
      getAll: () => cookieStore.getAll(),
      setAll(cookiesToSet) {
        try {
          cookiesToSet.forEach(({ name, value, options }) => cookieStore.set(name, value, options))
        } catch {
          // Server components can't set cookies; the proxy refreshes the session instead
        }
      },
    },
  })
}
