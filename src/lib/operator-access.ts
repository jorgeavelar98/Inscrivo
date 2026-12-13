/**
 * Who may open the operator console (/ops). Pure, so it is unit-tested without a session:
 * src/lib/operator-auth.ts feeds it the verified Supabase user and OPERATOR_EMAILS.
 */

export const OPS_HOME = '/ops'
export const OPS_LOGIN_PATH = '/ops/login'

/**
 * OPERATOR_EMAILS as a set of lowercase addresses: comma-separated, trimmed, case-insensitive.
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
  | { status: 'operator'; email: string }
  | { status: 'signed_out' }
  /** Signed in, but without a confirmed email on the allow-list */
  | { status: 'forbidden'; email: string | null }

export function operatorAccess(user: OperatorCandidate | null, allowed: ReadonlySet<string>): OperatorAccess {
  if (!user) return { status: 'signed_out' }
  const email = user.email?.trim().toLowerCase() || null
  if (!email || !user.email_confirmed_at || !allowed.has(email)) return { status: 'forbidden', email }
  return { status: 'operator', email }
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
