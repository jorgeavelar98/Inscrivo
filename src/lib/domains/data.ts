import 'server-only'
import type { Tables } from '@/lib/db/types'
import type { Db } from '@/lib/supabase/types'
import { ActionError } from '@/lib/actions'
import { maybeOne } from '@/lib/supabase/read'
import { dnsRecords, domainState, parseVerification, type DnsRecord, type DomainState } from './model'

export const DOMAIN_COLUMNS =
  'id, business_id, hostname, kind, apex_name, vercel_added_at, verified_at, misconfigured, removed_at, is_primary, check_attempts, checks_started_at, next_check_at, verification, created_at, claimed_until'

export type DomainRow = Pick<
  Tables<'domains'>,
  | 'id' | 'business_id' | 'hostname' | 'kind' | 'apex_name' | 'vercel_added_at' | 'verified_at' | 'misconfigured'
  | 'removed_at' | 'is_primary' | 'check_attempts' | 'checks_started_at' | 'next_check_at' | 'verification' | 'created_at' | 'claimed_until'
>

/** One of the business's own domains, not yet removed: the row a domain action works on, or `not_found`. */
export async function loadCustomDomain(admin: Db, businessId: string, domainId: string): Promise<DomainRow> {
  const row = await maybeOne(
    admin.from('domains').select(DOMAIN_COLUMNS).eq('id', domainId).eq('business_id', businessId).eq('kind', 'custom').is('removed_at', null).maybeSingle<DomainRow>(),
    'domain',
  )
  if (!row) throw new ActionError('not_found')
  return row
}

/** A domain as the dashboard shows it: what it is doing, and the DNS records still to add. */
export interface DomainView {
  id: string
  hostname: string
  isPrimary: boolean
  state: DomainState
  records: DnsRecord[]
}

export function toDomainView(row: DomainRow): DomainView {
  const verified = row.verified_at !== null
  // No next check and not live: the tick gave up waiting (model.ts, nextCheckAt)
  const state = domainState({ verified, misconfigured: row.misconfigured, paused: row.next_check_at === null })
  const records = state === 'live' ? [] : dnsRecords({ hostname: row.hostname, apexName: row.apex_name, verification: parseVerification(row.verification) })
  return { id: row.id, hostname: row.hostname, isPrimary: row.is_primary, state, records }
}

/** The business's custom domains for Website → Domains (its own `<slug>.<root>` address isn't one of them). */
export async function getBusinessDomains(db: Db, businessId: string): Promise<DomainView[]> {
  const { data, error } = await db.from('domains').select(DOMAIN_COLUMNS).eq('business_id', businessId).eq('kind', 'custom').is('removed_at', null).order('created_at').returns<DomainRow[]>()
  if (error) throw new Error(`load domains: ${error.message}`)
  return (data ?? []).map(toDomainView)
}
