import 'server-only'
import type { Json } from '@/lib/db/types'
import { createAdminClient } from '@/lib/supabase/admin'

/**
 * The business activity log (public.business_activity): who changed what. Team changes and every
 * operator action in a business's dashboard land here today; booking status changes can later.
 * Only server code writes it; owners and admins can read it.
 */
export interface ActivityActor {
  userId: string | null
  email: string | null
  /** customer: from their own booking link or /account (no member account; userId is null) */
  via: 'member' | 'operator' | 'system' | 'customer'
}

export function actorOf(ctx: { user: { id: string; email?: string | null }; via: 'member' | 'operator' }): ActivityActor {
  return { userId: ctx.user.id, email: ctx.user.email ?? null, via: ctx.via }
}

/** Appends one entry. Never throws: a logging failure must not undo the change it describes. */
export async function recordActivity(businessId: string, actor: ActivityActor, action: string, details: Record<string, Json> = {}): Promise<void> {
  const { error } = await createAdminClient().from('business_activity').insert({
    business_id: businessId,
    actor_id: actor.userId,
    actor_email: actor.email,
    via: actor.via,
    action,
    details,
  })
  if (error) console.error('[activity]', action, error.message)
}
