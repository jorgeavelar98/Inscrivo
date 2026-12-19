-- Phase 9, slice 1: one operator log, and every platform switch changed with its log entry.
--
-- public.platform_activity becomes the operator log: platform changes (business_id null) and
-- operator changes to one business (business_id set). It stays closed to anon and authenticated,
-- so a business's owners never read what the operator changed about them (decided 2026-12-18).
-- Support-mode actions inside a business's dashboard (operator.access) and billing system events
-- stay in business_activity, which the business's admins can read.
--
-- public.update_platform_settings() is the one way platform_settings changes: it updates the row
-- and logs what changed, from and to, in the same transaction, so no change goes unrecorded.

alter table public.platform_activity
  add column business_id uuid references public.businesses (id) on delete cascade;
create index platform_activity_business_idx on public.platform_activity (business_id, created_at desc)
  where business_id is not null;

-- Operator billing changes logged so far move to the operator log
insert into public.platform_activity (business_id, actor_email, action, details, created_at)
select business_id, actor_email, action, details, created_at
from public.business_activity
where action like 'operator.billing.%';
delete from public.business_activity where action like 'operator.billing.%';

/**
 * Applies p_patch (column name → new value) to the one platform_settings row and logs each column
 * that changed as {column: {from, to}} under platform.settings, with p_actor. An unknown column or
 * a value of the wrong type raises, and nothing is written. Returns the row as it is now.
 */
create or replace function public.update_platform_settings(p_patch jsonb, p_actor text)
returns public.platform_settings
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_known constant text[] := array['lockout_days', 'lock_takes_site_down', 'stripe_tax', 'billing_livemode'];
  v_before jsonb;
  v_next public.platform_settings;
  v_changes jsonb;
  v_key text;
begin
  if p_patch is null or jsonb_typeof(p_patch) <> 'object' then
    raise exception 'platform settings patch must be an object' using errcode = '22023';
  end if;
  for v_key in select jsonb_object_keys(p_patch) loop
    if not v_key = any (v_known) then
      raise exception 'unknown platform setting %', v_key using errcode = '22023';
    end if;
  end loop;

  select to_jsonb(s) into v_before from public.platform_settings s where s.id for update;
  -- The row as it would be: a value of the wrong type fails here, before anything is written
  v_next := jsonb_populate_record(null::public.platform_settings, v_before || p_patch);

  select coalesce(jsonb_object_agg(e.key, jsonb_build_object('from', v_before -> e.key, 'to', to_jsonb(v_next) -> e.key)), '{}'::jsonb)
    into v_changes
  from jsonb_each(p_patch) e
  where (v_before -> e.key) is distinct from (to_jsonb(v_next) -> e.key);

  if v_changes = '{}'::jsonb then
    return (select s from public.platform_settings s where s.id);
  end if;

  update public.platform_settings s set
    lockout_days = v_next.lockout_days,
    lock_takes_site_down = v_next.lock_takes_site_down,
    stripe_tax = v_next.stripe_tax,
    billing_livemode = v_next.billing_livemode,
    updated_at = now(),
    updated_by = nullif(p_actor, '')
  where s.id
  returning * into v_next;

  insert into public.platform_activity (actor_email, action, details)
  values (nullif(p_actor, ''), 'platform.settings', v_changes);
  return v_next;
end;
$$;

revoke all on function public.update_platform_settings(jsonb, text) from public, anon, authenticated;
grant execute on function public.update_platform_settings(jsonb, text) to service_role;
