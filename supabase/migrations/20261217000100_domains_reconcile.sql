-- Custom domains (Phase 7 review fixes): the state the one reconciler (src/lib/domains/reconcile.ts)
-- keeps on each row, and the sweep that gives every business address a row. Follows
-- 20261216120000_domains_state.sql, which hosted applied before these were added.

-- When the tick's reconcile step may next call Vercel for this row (add, verify, config-check, or
-- finish a removal). Backed off per row (src/lib/retry.ts, `nextCheckAt` in src/lib/domains/model.ts)
-- so a slow one never holds up others and a domain that never goes live is not polled forever.
-- Null: nothing to do (live), or given up after the check window; "Check again" sets it again.
alter table public.domains alter column next_check_at drop not null;

alter table public.domains
  -- Vercel's apex for the hostname: equal to it for a whole domain (served with a `www` redirect),
  -- different for a subdomain such as book.example.com (one CNAME, no www).
  add column apex_name text,
  -- Set once the hostname has been added to the Vercel project; null means "still to add".
  add column vercel_added_at timestamptz,
  -- Checks since checks_started_at, which drives the backoff and the give-up window.
  add column check_attempts integer not null default 0,
  add column checks_started_at timestamptz not null default now(),
  -- Held while one reconcile works on the row (an owner's action or the tick): a second one finds
  -- it busy instead of racing it, and an owner's removal can't be overwritten by a check that
  -- started before it. A lease: it lapses on its own if the holder is cut short.
  add column claimed_until timestamptz;

create index domains_due_idx on public.domains (next_check_at) where next_check_at is not null;

-- A live domain has nothing left to wait for.
update public.domains set next_check_at = null
  where removed_at is null and verified_at is not null and misconfigured = false;

comment on column public.domains.claimed_until is 'Lease held while a reconcile works on this row (src/lib/domains/reconcile.ts, claimDomain); null or past means free.';
comment on column public.domains.apex_name is 'Vercel''s apexName for the hostname; equal to hostname for a whole domain.';
comment on column public.domains.vercel_added_at is 'When the hostname was added to the Vercel project; null until then (the tick adds it).';
comment on column public.domains.check_attempts is 'Checks since checks_started_at; drives the backoff.';
comment on column public.domains.checks_started_at is 'Start of the give-up window; reset by the owner''s "Check again".';

-- Every business's own `<slug>.<root>` address, and every address it had before a rename, is a
-- `kind = ''subdomain''` row here, so each is registered with Vercel by the same reconciler as a
-- custom domain. This lists the ones with no row yet (a business created before this existed, or a
-- registration that never happened); the tick inserts them. The root is a parameter, not written here.
create or replace function public.missing_subdomains(p_root text, p_limit integer)
returns table (business_id uuid, hostname text)
language sql
stable
security definer
set search_path = ''
as $$
  select s.business_id, s.slug || '.' || lower(p_root)
  from (
    select b.id as business_id, b.slug from public.businesses b
    union
    select h.business_id, h.old_slug from public.business_slug_history h
  ) s
  where not exists (select 1 from public.domains d where d.hostname = s.slug || '.' || lower(p_root))
  order by s.slug
  limit greatest(p_limit, 0)
$$;
revoke execute on function public.missing_subdomains(text, integer) from public, anon, authenticated;
grant execute on function public.missing_subdomains(text, integer) to service_role;
