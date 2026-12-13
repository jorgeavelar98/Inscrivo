-- Team management and operator support access (WEBSITE-MANAGEMENT-AUDIT.md, phase W1).
--
-- * Invites may grant `owner`: operators onboarding a migrated business invite its owner.
-- * public.business_team(): members with their emails (auth.users isn't readable through the API).
-- * public.accept_member_invite(): the one atomic step from invite link to membership.
-- * public.business_activity: who changed what, including operators working in a business's
--   dashboard. Written by server code only; readable by the business's owners and admins.

-- ── Invites ─────────────────────────────────────────────────────────────────────────────────────

alter table public.member_invites drop constraint member_invites_role_check;
alter table public.member_invites
  add constraint member_invites_role_check check (role in ('owner', 'admin', 'member', 'support'));

-- One live invite per person per business; re-inviting revokes the previous one first
create unique index member_invites_one_live
  on public.member_invites (business_id, email)
  where accepted_at is null and revoked_at is null;

-- ── Team listing ────────────────────────────────────────────────────────────────────────────────

-- security definer to read auth.users; returns rows only to the business's own members (or to
-- server code using the service role, e.g. an operator in support mode)
create or replace function public.business_team(p_business_id uuid)
returns table (user_id uuid, email text, name text, role text, joined_at timestamptz)
language sql
stable
security definer
set search_path = ''
as $$
  select
    m.user_id,
    u.email::text,
    nullif(coalesce(u.raw_user_meta_data ->> 'full_name', u.raw_user_meta_data ->> 'name'), ''),
    m.role,
    m.created_at
  from public.business_members m
  join auth.users u on u.id = m.user_id
  where m.business_id = p_business_id
    and m.status = 'active'
    and ((select auth.role()) = 'service_role' or private.is_business_member(p_business_id))
  order by case m.role when 'owner' then 0 when 'admin' then 1 when 'member' then 2 else 3 end, m.created_at
$$;

revoke execute on function public.business_team(uuid) from public, anon;
grant execute on function public.business_team(uuid) to authenticated, service_role;

-- ── Accepting an invite ─────────────────────────────────────────────────────────────────────────

/**
 * Turns an invite into a membership for p_user_id, whose email must match the invite's. Locks the
 * invite row, so two clicks can't both succeed. Re-accepting one's own invite is a no-op success.
 * An existing active membership keeps the higher of its role and the invite's.
 * outcome: ok | invalid | revoked | expired | used | wrong_email
 */
create or replace function public.accept_member_invite(p_token_hash text, p_user_id uuid)
returns table (business_id uuid, role text, outcome text)
language plpgsql
security definer
set search_path = ''
as $$
#variable_conflict use_column
declare
  v_invite public.member_invites%rowtype;
  v_email text;
  v_rank constant jsonb := '{"support": 1, "member": 2, "admin": 3, "owner": 4}';
begin
  select * into v_invite from public.member_invites i where i.token_hash = p_token_hash for update;
  if not found then
    return query select null::uuid, null::text, 'invalid'::text;
    return;
  end if;

  if v_invite.accepted_at is not null then
    return query select v_invite.business_id, v_invite.role,
      (case when v_invite.accepted_by = p_user_id then 'ok' else 'used' end)::text;
    return;
  end if;
  if v_invite.revoked_at is not null then
    return query select v_invite.business_id, v_invite.role, 'revoked'::text;
    return;
  end if;
  if v_invite.expires_at <= now() then
    return query select v_invite.business_id, v_invite.role, 'expired'::text;
    return;
  end if;

  select u.email::text into v_email from auth.users u where u.id = p_user_id;
  if v_email is null or lower(v_email) <> lower(v_invite.email::text) then
    return query select v_invite.business_id, v_invite.role, 'wrong_email'::text;
    return;
  end if;

  insert into public.business_members as m (business_id, user_id, role, status)
  values (v_invite.business_id, p_user_id, v_invite.role, 'active')
  on conflict on constraint business_members_business_id_user_id_key do update
    set status = 'active',
        role = case
          when m.status = 'active' and (v_rank ->> m.role)::int > (v_rank ->> excluded.role)::int then m.role
          else excluded.role
        end;

  update public.member_invites
    set accepted_at = now(), accepted_by = p_user_id
    where id = v_invite.id;

  return query
    select v_invite.business_id, m.role, 'ok'::text
    from public.business_members m
    where m.business_id = v_invite.business_id and m.user_id = p_user_id;
end;
$$;

revoke execute on function public.accept_member_invite(text, uuid) from public, anon, authenticated;
grant execute on function public.accept_member_invite(text, uuid) to service_role;

-- ── Activity log ────────────────────────────────────────────────────────────────────────────────

create table public.business_activity (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses (id) on delete cascade,
  actor_id uuid references auth.users (id) on delete set null,
  -- Kept as text so the log still reads after the account is gone
  actor_email text,
  via text not null default 'member' check (via in ('member', 'operator', 'system')),
  -- Dotted verb, e.g. team.invite, team.role, operator.access
  action text not null,
  details jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);
create index business_activity_business_idx on public.business_activity (business_id, created_at desc);

alter table public.business_activity enable row level security;
create policy business_activity_read_admins on public.business_activity
  for select to authenticated using (private.is_business_admin(business_id));
-- No insert/update/delete policies: only server code (service role) writes the log.
