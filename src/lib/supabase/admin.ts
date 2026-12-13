import 'server-only'
import { createClient as createSupabaseClient } from '@supabase/supabase-js'
import type { Database } from '@/lib/db/types'
import { env } from '@/lib/env'

/**
 * Service-role client: bypasses RLS. Only for server code that has already checked who is asking
 * (requireBusinessAccess, a verified customer session, a signed webhook, the cron secret).
 */
export function createAdminClient() {
  return createSupabaseClient<Database>(env.supabaseUrl(), env.supabaseSecretKey(), {
    auth: { autoRefreshToken: false, persistSession: false },
  })
}

export type AdminClient = ReturnType<typeof createAdminClient>

/** The operator schema (leads, stripe events). */
export function createOperatorClient() {
  return createSupabaseClient<Database, 'inscrivo'>(env.supabaseUrl(), env.supabaseSecretKey(), {
    db: { schema: 'inscrivo' },
    auth: { autoRefreshToken: false, persistSession: false },
  })
}
