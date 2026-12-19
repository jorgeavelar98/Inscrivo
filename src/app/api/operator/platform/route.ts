import { type NextRequest } from 'next/server'
import { ZodError } from 'zod'
import { readOperatorJson } from '@/lib/operator-api'
import { getOperatorAccess } from '@/lib/operator-auth'
import { PlatformSettingRefused, updatePlatformSettings } from '@/lib/platform/settings'
import { syncLocks } from '@/lib/billing/tick'

/** Changes the platform's operator switches (src/lib/platform/settings.ts); each change is logged with it. */
export async function PATCH(request: NextRequest) {
  const parsed = await readOperatorJson(request)
  if ('error' in parsed) return parsed.error
  const access = await getOperatorAccess()
  if (access.status !== 'operator') return Response.json({ error: 'Forbidden' }, { status: 403 })
  try {
    // Another billing mode re-derives every business in the same transaction as the switch (the
    // platform_settings trigger, 20261218110000), so nothing here can leave it half done
    const settings = await updatePlatformSettings(parsed.body, access.email)
    // A new default number of days can lock or unlock businesses at once, and the lock itself has
    // to be right now, because it gates what every page of theirs shows. One set-based statement
    // does it; what each change calls for (caches, emails, card pages) is marked on each row by
    // the statement's own triggers and announced by the tick, so this request never waits on
    // per-business work it might not finish.
    await syncLocks()
    return Response.json({ ok: true, settings })
  } catch (error) {
    if (error instanceof PlatformSettingRefused) return Response.json({ error: error.code }, { status: 409 })
    if (error instanceof ZodError) return Response.json({ error: error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; ') }, { status: 400 })
    throw error
  }
}
