-- W4: the dashboard's Hours page saves the business's opening hours (schedules with no staff
-- member) as a whole week. Validation (ranges in order, no overlaps) lives in
-- src/lib/hours/model.ts; this only swaps the rows in one transaction.

/**
 * Replaces the business's own opening hours with p_rows, a JSON array of
 * { weekday: 0-6, start: 'HH:mm', end: 'HH:mm' } ('24:00' = midnight). Staff schedules are left
 * alone. Security invoker: RLS (editors only) applies, so an outsider deletes nothing and their
 * insert is refused. Returns the number of rows written.
 */
create or replace function public.save_business_hours(p_business_id uuid, p_rows jsonb)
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

  delete from public.schedules where business_id = p_business_id and staff_id is null;

  insert into public.schedules (business_id, weekday, start_time, end_time)
  select p_business_id, (r ->> 'weekday')::smallint, (r ->> 'start')::time, (r ->> 'end')::time
  from jsonb_array_elements(coalesce(p_rows, '[]'::jsonb)) as r;

  get diagnostics written = row_count;
  return written;
end;
$$;

revoke all on function public.save_business_hours(uuid, jsonb) from public, anon;
grant execute on function public.save_business_hours(uuid, jsonb) to authenticated, service_role;
