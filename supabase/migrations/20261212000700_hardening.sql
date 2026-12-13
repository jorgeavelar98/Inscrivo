-- Fixes found by the Supabase security advisor after the first hosted apply.
--
--   * apply_tenant_policies named policies from p_table::text, which is unqualified when the table's
--     schema is on the search_path ("domains", not "public.domains"), so split_part() returned ''
--     and policies came out as "_read_public", "_insert_editors", ... Access was right (names only
--     need to be unique per table); the names weren't. Fix the procedure, pin its search_path
--     (so p_table::text is always qualified) and rename the policies it already created.
--   * private.storage_business_id had no fixed search_path.
--   * The tables moved into legacy_* kept their old table grants to anon/authenticated. Schema
--     usage is already revoked, so they were unreachable, but pg_graphql still listed them.

create or replace procedure private.apply_tenant_policies(
  p_table regclass,
  p_read text,
  p_editor_writes boolean default true
)
language plpgsql
set search_path = ''
as $$
declare
  t text := p_table::text;
  short text := (select c.relname from pg_catalog.pg_class c where c.oid = p_table);
begin
  execute format('alter table %s enable row level security', t);

  if p_read = 'public' then
    execute format('create policy %I on %s for select to anon, authenticated using (true)', short || '_read_public', t);
  elsif p_read = 'members' then
    execute format(
      'create policy %I on %s for select to authenticated using (private.is_business_member(business_id))',
      short || '_read_members', t);
  elsif p_read is not null then
    raise exception 'unknown read mode %', p_read;
  end if;

  if p_editor_writes then
    execute format(
      'create policy %I on %s for insert to authenticated with check (private.is_business_editor(business_id))',
      short || '_insert_editors', t);
    execute format(
      'create policy %I on %s for update to authenticated using (private.is_business_editor(business_id)) with check (private.is_business_editor(business_id))',
      short || '_update_editors', t);
    execute format(
      'create policy %I on %s for delete to authenticated using (private.is_business_editor(business_id))',
      short || '_delete_editors', t);
  end if;
end;
$$;

do $$
declare
  p record;
begin
  for p in
    select tablename, policyname from pg_catalog.pg_policies
    where schemaname = 'public'
      and policyname in ('_read_public', '_read_members', '_insert_editors', '_update_editors', '_delete_editors')
  loop
    execute format('alter policy %I on public.%I rename to %I', p.policyname, p.tablename, p.tablename || p.policyname);
  end loop;
end;
$$;

alter function private.storage_business_id(text) set search_path = '';

revoke all on all tables in schema legacy_preordy from anon, authenticated;
revoke all on all tables in schema legacy_inscrivo from anon, authenticated;
