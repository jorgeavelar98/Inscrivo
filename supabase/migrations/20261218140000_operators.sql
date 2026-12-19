-- Phase 9, slice 3: operators added from /ops (decided 2026-12-18, option B).
--
-- OPERATOR_EMAILS (env) holds the permanent operators: they always get in, can't be removed from
-- /ops, and only they add or remove the operators kept here. Who may do that is decided in the app
-- (src/lib/operator-access.ts), which knows the env list; the database keeps the list closed to
-- everyone but the service role, and changes it only with its log entry, in one transaction.

create table public.operators (
  email text primary key check (email = lower(btrim(email)) and email ~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' and length(email) <= 254),
  added_by text,
  added_at timestamptz not null default now()
);

alter table public.operators enable row level security;
revoke all on public.operators from anon, authenticated;

/** Adds an operator and logs it (operators.add); false when they were already one. */
create function public.add_operator(p_email text, p_actor text)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
begin
  insert into public.operators (email, added_by) values (p_email, nullif(p_actor, ''))
  on conflict (email) do nothing;
  if not found then
    return false;
  end if;
  insert into public.platform_activity (actor_email, action, details)
  values (nullif(p_actor, ''), 'operators.add', jsonb_build_object('email', p_email));
  return true;
end;
$$;

/** Removes an operator and logs it (operators.remove); false when there was no such operator. */
create function public.remove_operator(p_email text, p_actor text)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
begin
  delete from public.operators where email = p_email;
  if not found then
    return false;
  end if;
  insert into public.platform_activity (actor_email, action, details)
  values (nullif(p_actor, ''), 'operators.remove', jsonb_build_object('email', p_email));
  return true;
end;
$$;

revoke all on function public.add_operator(text, text), public.remove_operator(text, text) from public, anon, authenticated;
grant execute on function public.add_operator(text, text), public.remove_operator(text, text) to service_role;
