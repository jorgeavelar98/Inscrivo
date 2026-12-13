import type { SupabaseClient } from '@supabase/supabase-js'
import type { Database } from '@/lib/db/types'

/**
 * Any Supabase client for the public schema: the member's session client (RLS applies) or the
 * service-role client. Business code receives one from requireBusinessAccess / getBusinessContext
 * (`ctx.db`) instead of creating its own, so the same action works for members and operators.
 */
export type Db = SupabaseClient<Database>
