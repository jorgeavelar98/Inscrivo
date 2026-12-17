-- Custom domains (Phase 7): state for the Vercel domains API, and narrows who can read `domains`.
-- This is the version applied to hosted on 2026-12-16. What came after (the reconciler's columns,
-- the due index, the subdomain sweep) is in 20261217000100_domains_reconcile.sql.
--
-- `verification` already held Vercel's answer as a catch-all jsonb; split out the fields the
-- dashboard actually renders a status from, and a soft-remove column so a domain mid-removal
-- (Vercel call in flight) can still be found and retried instead of disappearing immediately.
alter table public.domains
  add column misconfigured boolean,
  add column checked_at timestamptz,
  add column removed_at timestamptz,
  add column next_check_at timestamptz not null default now();

-- The public read policy exposed every business's hostnames and Vercel verification challenges
-- to anon through PostgREST; every real reader (resolveTenant, manageLink, businessAddresses)
-- already uses the admin client, so members-only is no loss and closes that off.
drop policy if exists domains_read_public on public.domains;
create policy domains_read_members on public.domains for select to authenticated using (private.is_business_member(business_id));

comment on column public.domains.misconfigured is 'Last answer from GET /v6/domains/{domain}/config: true once DNS points elsewhere or the cert cannot issue.';
comment on column public.domains.checked_at is 'When misconfigured was last refreshed (by the dashboard or the tick''s reconcile step).';
comment on column public.domains.removed_at is 'Soft-remove: set before the Vercel removal call, so a failed call can be retried instead of leaving an orphaned Vercel domain.';
comment on column public.domains.next_check_at is 'When the tick''s reconcile step may next call Vercel for this row.';
