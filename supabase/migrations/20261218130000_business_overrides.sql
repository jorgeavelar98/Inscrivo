-- Phase 9, slice 2: an operator's switches for one business, changed with their log entry.
--
-- public.operator_update_business() is the one way an operator changes a business's own switches:
--   entitlements   per-feature overrides of the plan (businesses.entitlements; a null removes the
--                  override, so the plan's value applies again)
--   status         active or suspended
--   lockout_days, deposit_fee_bps, lock_takes_site_down   (business_billing)
-- It updates the rows and logs each change, from and to, in the operator log (platform_activity,
-- with the business's id) in the same transaction. Owners can't read that log.
--
-- Reminders follow the booking entitlement as they follow a lock: a business whose plan or
-- override takes booking away sends none, and its bookings are marked again whenever the plan or
-- the override changes, so they are looked at under the new rule.

create or replace function public.operator_update_business(p_business uuid, p_patch jsonb, p_actor text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_flags constant text[] := array['website', 'booking', 'customDomain', 'removeBadge', 'deposits', 'prioritySupport'];
  v_billing_keys constant text[] := array['lockout_days', 'deposit_fee_bps', 'lock_takes_site_down'];
  v_key text;
  v_flag text;
  v_value jsonb;
  v_ent_before jsonb;
  v_ent jsonb;
  v_status_before text;
  v_status text;
  v_billing_before jsonb;
  v_billing public.business_billing;
  v_changes jsonb := '{}'::jsonb;
begin
  if p_patch is null or jsonb_typeof(p_patch) <> 'object' then
    raise exception 'business settings patch must be an object' using errcode = '22023';
  end if;

  select coalesce(b.entitlements, '{}'::jsonb), b.status into v_ent_before, v_status_before
  from public.businesses b where b.id = p_business for update;
  if not found then
    raise exception 'business % not found', p_business using errcode = 'P0002';
  end if;
  select to_jsonb(x) into v_billing_before from public.business_billing x where x.business_id = p_business for update;
  if v_billing_before is null then
    raise exception 'business % has no billing row', p_business using errcode = 'P0002';
  end if;

  v_ent := v_ent_before;
  v_status := v_status_before;
  for v_key in select jsonb_object_keys(p_patch) loop
    v_value := p_patch -> v_key;
    if v_key = 'entitlements' then
      if jsonb_typeof(v_value) <> 'object' then
        raise exception 'entitlements must be an object' using errcode = '22023';
      end if;
      for v_flag in select jsonb_object_keys(v_value) loop
        if v_flag = 'staffCount' then
          if jsonb_typeof(v_value -> v_flag) not in ('number', 'null')
             or (jsonb_typeof(v_value -> v_flag) = 'number' and ((v_value ->> v_flag)::numeric not between 1 and 500 or (v_value ->> v_flag)::numeric % 1 <> 0)) then
            raise exception 'staffCount must be a whole number from 1 to 500, or null' using errcode = '22023';
          end if;
        elsif v_flag = any (v_flags) then
          if jsonb_typeof(v_value -> v_flag) not in ('boolean', 'null') then
            raise exception 'entitlement % must be true, false or null', v_flag using errcode = '22023';
          end if;
        else
          raise exception 'unknown entitlement %', v_flag using errcode = '22023';
        end if;
        -- A null takes the override away: the plan's value applies again
        v_ent := case when jsonb_typeof(v_value -> v_flag) = 'null' then v_ent - v_flag else v_ent || jsonb_build_object(v_flag, v_value -> v_flag) end;
        if (v_ent_before -> v_flag) is distinct from (v_ent -> v_flag) then
          v_changes := v_changes || jsonb_build_object('entitlements.' || v_flag, jsonb_build_object('from', coalesce(v_ent_before -> v_flag, 'null'::jsonb), 'to', coalesce(v_ent -> v_flag, 'null'::jsonb)));
        end if;
      end loop;
    elsif v_key = 'status' then
      if v_value not in ('"active"'::jsonb, '"suspended"'::jsonb) then
        raise exception 'status must be active or suspended' using errcode = '22023';
      end if;
      v_status := v_value #>> '{}';
      if v_status is distinct from v_status_before then
        v_changes := v_changes || jsonb_build_object('status', jsonb_build_object('from', v_status_before, 'to', v_status));
      end if;
    elsif not v_key = any (v_billing_keys) then
      raise exception 'unknown business setting %', v_key using errcode = '22023';
    end if;
  end loop;

  -- Billing columns: the row as it would be (a wrong type fails here, the table's checks at the update)
  v_billing := jsonb_populate_record(null::public.business_billing, v_billing_before || (p_patch - 'entitlements' - 'status'));
  foreach v_key in array v_billing_keys loop
    if p_patch ? v_key and (v_billing_before -> v_key) is distinct from (to_jsonb(v_billing) -> v_key) then
      v_changes := v_changes || jsonb_build_object(v_key, jsonb_build_object('from', v_billing_before -> v_key, 'to', to_jsonb(v_billing) -> v_key));
    end if;
  end loop;

  if v_changes = '{}'::jsonb then
    return v_changes;
  end if;

  if v_ent is distinct from v_ent_before or v_status is distinct from v_status_before then
    update public.businesses set entitlements = v_ent, status = v_status where id = p_business;
  end if;
  if v_changes ?| v_billing_keys then
    update public.business_billing set
      lockout_days = v_billing.lockout_days,
      deposit_fee_bps = v_billing.deposit_fee_bps,
      lock_takes_site_down = v_billing.lock_takes_site_down,
      updated_at = now()
    where business_id = p_business;
  end if;

  insert into public.platform_activity (business_id, actor_email, action, details)
  values (p_business, nullif(p_actor, ''), 'business.settings', v_changes);
  return v_changes;
end;
$$;

revoke all on function public.operator_update_business(uuid, jsonb, text) from public, anon, authenticated;
grant execute on function public.operator_update_business(uuid, jsonb, text) to service_role;

-- Reminders: marked again when what decides them changes, booking (the plan or its override) now included
drop trigger businesses_reminders_changed on public.businesses;
create trigger businesses_reminders_changed after update of booking_settings, status, plan, entitlements on public.businesses
  for each row when (
    old.booking_settings -> 'reminderHoursBefore' is distinct from new.booking_settings -> 'reminderHoursBefore'
    or old.status is distinct from new.status
    or old.plan is distinct from new.plan
    or old.entitlements -> 'booking' is distinct from new.entitlements -> 'booking'
  )
  execute function private.mark_business_reminders();
