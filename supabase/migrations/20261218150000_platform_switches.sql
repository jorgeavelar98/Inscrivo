-- Phase 9, slice 4: the platform switches that were env vars or code (decided 2026-12-18).
--
--   support_email       the address owners are told to write to (Plan page, team invites' reply-to);
--                       null: SUPPORT_EMAIL, else the code's default
--   contact_inbox       where the marketing site's contact form sends inquiries (was in the code)
--   alert_emails        who gets the operator alerts (billing); empty: every operator
--   lead_assignees      the names leads can be assigned to; null: OPERATOR_ASSIGNEES
--   google_sign_in      the "Continue with Google" button on the dashboard's sign-in; null: follow
--                       NEXT_PUBLIC_GOOGLE_AUTH_ENABLED, so nothing changes on deploy. It never
--                       touches Supabase Auth's Google provider.
--   phone_verification  customers verify by SMS code; works only while Twilio is configured (the
--                       app refuses to turn it on otherwise)
--
-- Each changes only through public.update_platform_settings, logged in the same transaction.

create function private.is_email(p text)
returns boolean
language sql
immutable
set search_path = ''
as $$ select p = lower(btrim(p)) and length(p) <= 254 and p ~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' $$;

create function private.are_emails(p text[])
returns boolean
language sql
immutable
set search_path = ''
as $$ select coalesce(bool_and(private.is_email(e)), true) and cardinality(p) <= 10 and cardinality(p) = (select count(distinct e) from unnest(p) e) from unnest(p) e $$;

create function private.are_names(p text[])
returns boolean
language sql
immutable
set search_path = ''
as $$ select coalesce(bool_and(e = btrim(e) and length(e) between 1 and 60), true) and cardinality(p) <= 20 and cardinality(p) = (select count(distinct e) from unnest(p) e) from unnest(p) e $$;

alter table public.platform_settings
  add column support_email text check (support_email is null or private.is_email(support_email)),
  add column contact_inbox text,
  add column alert_emails text[] not null default '{}' check (private.are_emails(alert_emails)),
  add column lead_assignees text[] check (lead_assignees is null or private.are_names(lead_assignees)),
  add column google_sign_in boolean,
  add column phone_verification boolean not null default false;

-- Inquiries keep going where the code sent them until an operator changes it
update public.platform_settings set contact_inbox = 'ad.victoriam.ventures@gmail.com';
alter table public.platform_settings
  alter column contact_inbox set not null,
  add constraint platform_settings_contact_inbox_check check (private.is_email(contact_inbox));

create or replace function public.update_platform_settings(p_patch jsonb, p_actor text)
returns public.platform_settings
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_known constant text[] := array[
    'lockout_days', 'lock_takes_site_down', 'stripe_tax', 'billing_livemode',
    'support_email', 'contact_inbox', 'alert_emails', 'lead_assignees', 'google_sign_in', 'phone_verification'
  ];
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
    support_email = v_next.support_email,
    contact_inbox = v_next.contact_inbox,
    alert_emails = v_next.alert_emails,
    lead_assignees = v_next.lead_assignees,
    google_sign_in = v_next.google_sign_in,
    phone_verification = v_next.phone_verification,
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
