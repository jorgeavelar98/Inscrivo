-- Phase 0: park the Preordy and InscrivoSites tables in their own schemas, rows and all.
--
-- ALTER ... SET SCHEMA keeps rows, ids, constraints, indexes, triggers and policies. Nothing is
-- dropped. The legacy schemas are not exposed to PostgREST and anon/authenticated lose access, so
-- only the service role (scripts/migrate-legacy.ts) can read them. Each move is guarded, so this
-- also runs cleanly on a fresh local database where none of these tables exist.

create schema if not exists legacy_preordy;
create schema if not exists legacy_inscrivo;

do $$
declare
  t text;
begin
  foreach t in array array[
    'vendors', 'vendor_members', 'vendor_invites', 'categories', 'items', 'pickup_windows',
    'recurring_pickup_windows', 'blocked_dates', 'orders', 'category_option_groups', 'feature_flags_global'
  ] loop
    if to_regclass(format('public.%I', t)) is not null then
      execute format('alter table public.%I set schema legacy_preordy', t);
    end if;
  end loop;

  -- Helper functions the moved policies call. Policies reference them by oid, so they keep working.
  if to_regprocedure('public.is_vendor_member(uuid)') is not null then
    alter function public.is_vendor_member(uuid) set schema legacy_preordy;
  end if;
  if to_regprocedure('public.vendor_role(uuid)') is not null then
    alter function public.vendor_role(uuid) set schema legacy_preordy;
  end if;

  if to_regclass('inscrivo.client_overview') is not null then
    alter view inscrivo.client_overview set schema legacy_inscrivo;
  end if;

  foreach t in array array[
    'clients', 'client_hosting', 'client_secrets', 'client_billing', 'magic_links', 'photos', 'quote_requests'
  ] loop
    if to_regclass(format('inscrivo.%I', t)) is not null then
      execute format('alter table inscrivo.%I set schema legacy_inscrivo', t);
    end if;
  end loop;

  -- This job names its table in a string, so it would fail every hour once the table moves.
  if exists (select 1 from cron.job where jobname = 'inscrivo-cleanup-magic-links') then
    perform cron.unschedule('inscrivo-cleanup-magic-links');
  end if;
end;
$$;

revoke all on schema legacy_preordy from anon, authenticated;
revoke all on schema legacy_inscrivo from anon, authenticated;
grant usage on schema legacy_preordy, legacy_inscrivo to service_role;
grant select on all tables in schema legacy_preordy to service_role;
grant select on all tables in schema legacy_inscrivo to service_role;
