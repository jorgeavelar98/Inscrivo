import 'server-only'

/**
 * Work that runs after a change is committed (emails, closing open payment pages, housekeeping).
 * Money moves before follow-ups (a refund right after the status change). What a failure does
 * depends on who called:
 * - 'log' (a member's or customer's request): it must never fail the action that made the
 *   change, or the caller would report a failure for something that happened and a retry would
 *   hit a conflict or make a duplicate. The failure is logged and `fallback` returned.
 * - 'throw' (a Stripe event, which is retried with backoff until it succeeds): the failure goes
 *   through, so the event is retried and the repeat does what was missed (an email is queued once
 *   in the outbox, src/lib/email/outbox.ts, so a repeat only queues what is missing).
 */
export type OnFailure = 'log' | 'throw'

export async function followUp<T>(label: string, job: () => Promise<T>, fallback: T, onFailure: OnFailure = 'log'): Promise<T> {
  try {
    return await job()
  } catch (error) {
    console.error(`[follow-up] ${label}:`, error instanceof Error ? error.message : error)
    if (onFailure === 'throw') throw error
    return fallback
  }
}

/** How a follow-up the caller reports went: done, not asked for, or failed with an error code */
export type StepOutcome = { status: 'done' } | { status: 'skipped' } | { status: 'failed'; error: string }
export const SKIPPED: StepOutcome = { status: 'skipped' }

/**
 * A follow-up whose outcome is shown to the person who asked (onboarding's owner invite and
 * offer), instead of only logged: an action's refusal (`{ ok: false, error }`) and a thrown error
 * both come back as `failed`, so the change it follows is never reported as failed, and the person
 * still sees which step didn't happen and can do it by hand.
 */
export async function reportedFollowUp(label: string, job: () => Promise<{ ok: true } | { ok: false; error: string }>): Promise<StepOutcome> {
  return followUp<StepOutcome>(
    label,
    async () => {
      const result = await job()
      if (result.ok) return { status: 'done' }
      console.error(`[follow-up] ${label}: refused (${result.error})`)
      return { status: 'failed', error: result.error }
    },
    { status: 'failed', error: 'unknown' },
  )
}
