-- Phase 7: an operator-onboarded business starts with one unlinked provider (staff row named
-- after the business, no login yet). Accepting its owner invite now links that row to the new
-- owner's membership. Same function as 20261212001000, plus the link step.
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
  v_member uuid;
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
        end
    returning m.id into v_member;

  -- A business an operator onboarded has one provider, a staff row named after the business with
  -- no login to link (seedBusiness). Its owner taking it over links that row to their membership,
  -- so they see their own calendar and the business keeps a provider. Only while no staff row is
  -- linked to anyone, so an owner joining a business that already has a team changes nothing.
  if v_invite.role = 'owner' then
    update public.staff set member_id = v_member
    where id = (select s.id from public.staff s where s.business_id = v_invite.business_id order by s.created_at, s.id limit 1)
      and member_id is null
      and not exists (select 1 from public.staff s2 where s2.business_id = v_invite.business_id and s2.member_id is not null);
  end if;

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
