-- Role changes and removals go through one locked step, so two owners demoting or removing each
-- other at the same moment can't leave a business without an owner (src/lib/team/actions.ts).
-- The permission rules stay in src/lib/team/rules.ts; this only re-checks "last owner" under a lock.

/**
 * Sets a member's role, or removes them when p_role is null.
 * outcome: ok | not_found | last_owner
 */
create or replace function public.update_team_member(p_business_id uuid, p_user_id uuid, p_role text)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_current text;
begin
  -- Serializes team changes per business
  perform 1 from public.businesses b where b.id = p_business_id for update;

  select m.role into v_current
  from public.business_members m
  where m.business_id = p_business_id and m.user_id = p_user_id and m.status = 'active';
  if not found then
    return 'not_found';
  end if;

  if v_current = 'owner' and (p_role is null or p_role <> 'owner') and not exists (
    select 1 from public.business_members m
    where m.business_id = p_business_id and m.status = 'active' and m.role = 'owner' and m.user_id <> p_user_id
  ) then
    return 'last_owner';
  end if;

  if p_role is null then
    update public.business_members m set status = 'removed'
    where m.business_id = p_business_id and m.user_id = p_user_id;
  else
    update public.business_members m set role = p_role
    where m.business_id = p_business_id and m.user_id = p_user_id;
  end if;
  return 'ok';
end;
$$;

revoke execute on function public.update_team_member(uuid, uuid, text) from public, anon, authenticated;
grant execute on function public.update_team_member(uuid, uuid, text) to service_role;
