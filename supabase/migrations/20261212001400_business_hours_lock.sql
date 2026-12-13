-- Two saves of the Hours page at the same moment could both keep their week: under READ COMMITTED
-- the second save's delete doesn't see the rows the first one just inserted. A transaction-scoped
-- advisory lock per business makes the saves take turns. (An advisory lock needs no privileges, so
-- it works for staff editors under RLS and for the service role alike.)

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

  -- Released at commit or rollback
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('save_business_hours:' || p_business_id::text, 0));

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
