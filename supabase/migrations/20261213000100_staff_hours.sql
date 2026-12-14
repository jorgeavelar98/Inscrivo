-- Phase 3: the dashboard's Staff pages. A staff member's weekly hours are saved as a whole week
-- (validation lives in src/lib/hours/model.ts, shared with the business's opening hours), and the
-- staff list can be reordered. Both are security invoker, so RLS (editors only) applies.

/**
 * Replaces one staff member's weekly hours with p_rows, a JSON array of
 * { weekday: 0-6, start: 'HH:mm', end: 'HH:mm' } ('24:00' = midnight). An empty array means the
 * staff member works the business's opening hours. The staff member must belong to
 * p_business_id. Returns the number of rows written.
 */
create or replace function public.save_staff_hours(p_business_id uuid, p_staff_id uuid, p_rows jsonb)
returns integer
language plpgsql
security invoker
set search_path = ''
as $$
declare
  written integer;
begin
  if jsonb_typeof(coalesce(p_rows, '[]'::jsonb)) <> 'array' then
    raise exception 'p_rows must be an array' using errcode = '22023';
  end if;
  if not exists (select 1 from public.staff s where s.id = p_staff_id and s.business_id = p_business_id) then
    raise exception 'staff member not found' using errcode = 'P0002';
  end if;

  -- Two saves at once take turns (see 20261212001400_business_hours_lock.sql)
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('save_staff_hours:' || p_staff_id::text, 0));

  delete from public.schedules where business_id = p_business_id and staff_id = p_staff_id;

  insert into public.schedules (business_id, staff_id, weekday, start_time, end_time)
  select p_business_id, p_staff_id, (r ->> 'weekday')::smallint, (r ->> 'start')::time, (r ->> 'end')::time
  from jsonb_array_elements(coalesce(p_rows, '[]'::jsonb)) as r;

  get diagnostics written = row_count;
  return written;
end;
$$;

revoke all on function public.save_staff_hours(uuid, uuid, jsonb) from public, anon;
grant execute on function public.save_staff_hours(uuid, uuid, jsonb) to authenticated, service_role;

/** Sets staff.sort to the position in p_ids (rows of other businesses are ignored). */
create or replace function public.reorder_staff(p_business_id uuid, p_ids uuid[])
returns integer
language sql
security invoker
set search_path = ''
as $$
  with updated as (
    update public.staff s
    set sort = (o.ord - 1)::integer
    from unnest(p_ids) with ordinality as o(id, ord)
    where s.id = o.id and s.business_id = p_business_id and s.sort is distinct from (o.ord - 1)::integer
    returning 1
  )
  select count(*)::integer from updated
$$;

revoke all on function public.reorder_staff(uuid, uuid[]) from public, anon;
grant execute on function public.reorder_staff(uuid, uuid[]) to authenticated, service_role;
