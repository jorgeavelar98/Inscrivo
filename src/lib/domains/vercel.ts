import 'server-only'
import { env } from '@/lib/env'

/**
 * The Vercel domains API, for Website → Domains: add a domain to the project, read back its DNS
 * and SSL status, confirm ownership, remove it. Needs a **team-scoped** access token
 * (VERCEL_PERSONAL_ACCESS_TOKEN): a project-scoped token is refused by the config-check endpoint,
 * which is a team-level resource. `VERCEL_PROJECT_ID` and `VERCEL_TEAM_ID` name the project.
 *
 * `verified` (ownership, from add/verify) and `misconfigured` (DNS/SSL, from the config check)
 * are two different questions — see domainState() in model.ts, which is the only place they're
 * turned into one answer for the dashboard.
 */

export interface VercelHandle {
  token: string
  projectId: string
  teamId: string
}

export function getVercel(): VercelHandle | null {
  const token = env.vercelToken()
  const projectId = env.vercelProjectId()
  const teamId = env.vercelTeamId()
  if (!token || !projectId || !teamId) return null
  return { token, projectId, teamId }
}

/** A problem talking to Vercel that isn't a specific, known refusal (network, 5xx, a bad body). */
export class VercelApiError extends Error {
  constructor(
    message: string,
    public status?: number,
  ) {
    super(message)
  }
}

/** Vercel's "slow down" (429): a caller working through many domains stops for now instead of making it worse. */
export function isRateLimited(error: unknown): boolean {
  return error instanceof VercelApiError && error.status === 429
}

async function call<T>(handle: VercelHandle, path: string, init: RequestInit = {}): Promise<T> {
  const url = new URL(`https://api.vercel.com${path}`)
  url.searchParams.set('teamId', handle.teamId)
  let res: Response
  try {
    res = await fetch(url, {
      ...init,
      headers: { Authorization: `Bearer ${handle.token}`, 'Content-Type': 'application/json', ...init.headers },
      signal: AbortSignal.timeout(15_000),
    })
  } catch (error) {
    throw new VercelApiError(error instanceof Error ? error.message : 'network error')
  }
  const body = await res.json().catch(() => null)
  if (!res.ok) throw new VercelApiError((body as { error?: { message?: string } } | null)?.error?.message ?? `Vercel ${res.status}`, res.status)
  return body as T
}

export interface VercelVerificationChallenge {
  type: string
  domain: string
  value: string
  reason: string
}

export interface VercelDomainResult {
  name: string
  apexName: string
  verified: boolean
  /** Epoch milliseconds Vercel recorded the domain on the project; what tells a domain this platform added from one that was already there */
  createdAt?: number
  verification?: VercelVerificationChallenge[]
}

/**
 * POST /v10/projects/{id}/domains. A 409 means the hostname is already on the project: `existed`
 * is true and `domain` is what is there. Whether that domain is this caller's to use is not for
 * this file to say (`ownsProjectDomain` in model.ts); adopting it silently is how a hostname the
 * platform already serves could be claimed by an owner.
 */
export async function addProjectDomain(handle: VercelHandle, name: string, redirectTo?: string): Promise<{ domain: VercelDomainResult; existed: boolean }> {
  try {
    const domain = await call<VercelDomainResult>(handle, `/v10/projects/${handle.projectId}/domains`, {
      method: 'POST',
      body: JSON.stringify(redirectTo ? { name, redirect: redirectTo, redirectStatusCode: 308 } : { name }),
    })
    return { domain, existed: false }
  } catch (error) {
    if (error instanceof VercelApiError && error.status === 409) return { domain: await getProjectDomain(handle, name), existed: true }
    throw error
  }
}

/** GET /v9/projects/{id}/domains/{domain} */
export async function getProjectDomain(handle: VercelHandle, name: string): Promise<VercelDomainResult> {
  return call<VercelDomainResult>(handle, `/v9/projects/${handle.projectId}/domains/${encodeURIComponent(name)}`)
}

/** The domain on the project, or null when it isn't there (a 404). */
export async function findProjectDomain(handle: VercelHandle, name: string): Promise<VercelDomainResult | null> {
  try {
    return await getProjectDomain(handle, name)
  } catch (error) {
    if (error instanceof VercelApiError && error.status === 404) return null
    throw error
  }
}

/** POST /v9/projects/{id}/domains/{domain}/verify: attempts to confirm an unverified domain's TXT challenge. */
export async function verifyProjectDomain(handle: VercelHandle, name: string): Promise<VercelDomainResult> {
  return call<VercelDomainResult>(handle, `/v9/projects/${handle.projectId}/domains/${encodeURIComponent(name)}/verify`, { method: 'POST' })
}

export interface VercelDomainConfig {
  misconfigured: boolean
  recommendedIPv4: { value: string[] }[]
  recommendedCNAME: { value: string }[]
}

/** GET /v6/domains/{domain}/config: DNS/SSL status, and the records to recommend (never hard-coded). */
export async function getDomainConfig(handle: VercelHandle, name: string): Promise<VercelDomainConfig> {
  return call<VercelDomainConfig>(handle, `/v6/domains/${encodeURIComponent(name)}/config?projectIdOrName=${handle.projectId}`)
}

/** A 404 on a removal means it is already gone, which is what was asked for. */
async function ignoreMissing(handle: VercelHandle, path: string, init: RequestInit): Promise<void> {
  try {
    await call(handle, path, { method: 'DELETE', ...init })
  } catch (error) {
    if (!(error instanceof VercelApiError && error.status === 404)) throw error
  }
}

/**
 * DELETE /v9/projects/{id}/domains/{domain}. `removeRedirects` also drops every domain of the
 * project that redirects to this one (the `www` form): Vercel won't drop a redirect's target
 * from under it.
 */
export async function removeProjectDomain(handle: VercelHandle, name: string, opts: { removeRedirects?: boolean } = {}): Promise<void> {
  await ignoreMissing(handle, `/v9/projects/${handle.projectId}/domains/${encodeURIComponent(name)}`, opts.removeRedirects ? { body: JSON.stringify({ removeRedirects: true }) } : {})
}

/** Deletes the team's own record of a domain, so the same hostname can be added again later with no leftover association. */
export async function deleteTeamDomain(handle: VercelHandle, name: string): Promise<void> {
  await ignoreMissing(handle, `/v5/domains/${encodeURIComponent(name)}`, {})
}
