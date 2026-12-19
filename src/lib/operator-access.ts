/**
 * Who may open the operator console (/ops). Pure, so it is unit-tested without a session:
 * src/lib/operator-auth.ts feeds it the verified Supabase user, OPERATOR_EMAILS and public.operators.
 */

export const OPS_HOME = '/ops'
export const OPS_LOGIN_PATH = '/ops/login'

/**
 * OPERATOR_EMAILS (the permanent operators) as a set of lowercase addresses: comma-separated, trimmed, case-insensitive.
 * An empty or unset value gives an empty set, so nobody gets in.
 */
export function parseOperatorEmails(raw: string | null | undefined): ReadonlySet<string> {
  const emails = new Set<string>()
  for (const entry of (raw ?? '').split(',')) {
    const email = entry.trim().toLowerCase()
    if (email) emails.add(email)
  }
  return emails
}

/** The parts of a Supabase user this check reads. */
export type OperatorCandidate = { email?: string | null; email_confirmed_at?: string | null }

export type OperatorAccess =
  /** `root`: on OPERATOR_EMAILS, a permanent operator who may add and remove the others */
  | { status: 'operator'; email: string; root: boolean }
  | { status: 'signed_out' }
  /** Signed in, but without a confirmed email on the allow-list */
  | { status: 'forbidden'; email: string | null }

/** The candidate's address, lowercase and trimmed, when it is confirmed; else null. */
function confirmedEmail(user: OperatorCandidate): string | null {
  const email = user.email?.trim().toLowerCase() || null
  return email && user.email_confirmed_at ? email : null
}

/**
 * Who may open the console: a confirmed email among the permanent operators (`roots`,
 * OPERATOR_EMAILS) or the ones added from /ops (`added`, public.operators).
 */
export function operatorAccess(user: OperatorCandidate | null, roots: ReadonlySet<string>, added: ReadonlySet<string> = new Set()): OperatorAccess {
  if (!user) return { status: 'signed_out' }
  const email = user.email?.trim().toLowerCase() || null
  const confirmed = confirmedEmail(user)
  if (confirmed && roots.has(confirmed)) return { status: 'operator', email: confirmed, root: true }
  if (confirmed && added.has(confirmed)) return { status: 'operator', email: confirmed, root: false }
  return { status: 'forbidden', email }
}

/**
 * The address to look up among the added operators, or null when that can't change the answer
 * (signed out, unconfirmed, or already a permanent operator): so a member's dashboard request
 * never asks the operators table.
 */
export function operatorLookupFor(user: OperatorCandidate | null, roots: ReadonlySet<string>): string | null {
  const email = user ? confirmedEmail(user) : null
  return email && !roots.has(email) ? email : null
}

/** An address as public.operators keeps it (lowercase, trimmed), or null when it isn't one. */
export function normalizeOperatorEmail(raw: unknown): string | null {
  if (typeof raw !== 'string') return null
  const email = raw.trim().toLowerCase()
  return email.length <= 254 && /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email) ? email : null
}

export type OperatorChangeRefusal = 'not_root' | 'invalid_email' | 'permanent' | 'already_operator' | 'not_operator'

/**
 * Whether `actor` may add or remove `email` as an operator. Only a permanent operator changes the
 * list, and never a permanent one (they live in OPERATOR_EMAILS), so nobody can lock every
 * operator out from /ops.
 */
export function operatorChangeRefusal(
  change: { kind: 'add' | 'remove'; email: unknown },
  actor: { root: boolean },
  roots: ReadonlySet<string>,
  added: ReadonlySet<string>,
): OperatorChangeRefusal | null {
  if (!actor.root) return 'not_root'
  const email = normalizeOperatorEmail(change.email)
  if (!email) return 'invalid_email'
  if (roots.has(email)) return 'permanent'
  if (change.kind === 'add' && added.has(email)) return 'already_operator'
  if (change.kind === 'remove' && !added.has(email)) return 'not_operator'
  return null
}

export function isOpsPath(path: string): boolean {
  return path === OPS_HOME || path.startsWith(`${OPS_HOME}/`) || path.startsWith(`${OPS_HOME}?`)
}

function isLoginPath(path: string): boolean {
  return path === OPS_LOGIN_PATH || path.startsWith(`${OPS_LOGIN_PATH}/`) || path.startsWith(`${OPS_LOGIN_PATH}?`)
}

/**
 * Where to go after operator sign-in: a same-site /ops path, never the login page itself (which
 * would loop), else the console home.
 */
export function opsNextPath(next: unknown): string {
  if (typeof next !== 'string' || next.startsWith('//') || next.startsWith('/\\')) return OPS_HOME
  return isOpsPath(next) && !isLoginPath(next) ? next : OPS_HOME
}

/** The operator sign-in page, returning to `next` afterwards. */
export function opsLoginUrl(next: string): string {
  const target = opsNextPath(next)
  return target === OPS_HOME ? OPS_LOGIN_PATH : `${OPS_LOGIN_PATH}?next=${encodeURIComponent(target)}`
}
