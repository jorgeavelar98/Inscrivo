-- Phase 6: customers change their own bookings, reminders, calendar feeds.
--
-- 1. reschedule_booking: the one way a booking's time changes (src/lib/booking/change.ts,
--    changeBookingTime). Server only, like transition_booking: the server action has already
--    checked the customer's link or sign-in, the business's rules and the slot; this holds what
--    only the database can under concurrency: the booking is still the one the customer saw
--    (version), the staff member belongs to the business, the day's cap (place_conflict, leaving
--    the booking itself out) and no double booking (bookings_no_overlap).
-- 2. business_activity.via accepts 'customer' (a customer's cancel or move is logged).
-- 3. calendar_feeds: one live feed per business and per staff member, and when it was last fetched.
-- 4. The reminder scan reads upcoming pending, confirmed and ready bookings by start.

create function public.reschedule_booking(
  p_booking_id uuid,
  p_expected_version bigint,
  p_staff_id uuid,
  p_starts_at timestamptz,
  p_ends_at timestamptz,
  p_local_date date,
  p_buffer_min integer,
  p_audit jsonb
)
returns bigint
language plpgsql
security definer
set search_path = ''
as $$
declare
  b record;
  v_range tstzrange;
  v_conflict text;
  v_version bigint;
begin
  select x.business_id, x.status, x.type, x.version
    into b
  from public.bookings x
  where x.id = p_booking_id
  for update;

  if not found then
    raise exception 'NOT_FOUND' using errcode = 'P0002';
  end if;
  -- Only an appointment still waiting or confirmed moves (a held one finishes paying first)
  if b.type <> 'appointment' or b.status not in ('pending', 'confirmed') then
    raise exception 'WRONG_STATUS' using errcode = 'P0001';
  end if;
  -- Moved as the customer saw it: a payment or an owner's change since refuses
  if b.version <> p_expected_version then
    raise exception 'STALE' using errcode = 'P0001';
  end if;
  if p_starts_at is null or p_ends_at is null or p_ends_at <= p_starts_at or p_local_date is null
     or p_buffer_min is null or p_buffer_min < 0 then
    raise exception 'invalid time';
  end if;
  if jsonb_typeof(p_audit) <> 'object' then
    raise exception 'audit entry must be an object';
  end if;
  if not exists (
    select 1 from public.staff s
    where s.id = p_staff_id and s.business_id = b.business_id and s.is_active
  ) then
    raise exception 'STAFF_INVALID' using errcode = 'P0001';
  end if;

  v_range := tstzrange(p_starts_at, p_ends_at + make_interval(mins => p_buffer_min), '[)');

  -- Holds past their expiry stop blocking right away, as in create_booking
  update public.bookings x
  set status = 'expired',
      audit = x.audit || jsonb_build_array(jsonb_build_object(
        'at', now(), 'actor', 'system', 'action', 'expired', 'from', 'awaiting_payment', 'to', 'expired'))
  where x.staff_id = p_staff_id
    and x.status = 'awaiting_payment'
    and x.hold_expires_at < now()
    and x.blocked_range && v_range;

  v_conflict := private.place_conflict(b.business_id, 'appointment', null, p_local_date, p_booking_id);
  if v_conflict is not null then
    raise exception '%', v_conflict;
  end if;

  begin
    update public.bookings x
    set staff_id = p_staff_id,
        starts_at = p_starts_at,
        ends_at = p_ends_at,
        local_date = p_local_date,
        blocked_range = v_range,
        audit = x.audit || jsonb_build_array(p_audit)
    where x.id = p_booking_id
    returning x.version into v_version;
  exception when exclusion_violation then
    raise exception 'SLOT_TAKEN';
  end;
  return v_version;
end;
$$;

revoke all on function public.reschedule_booking(uuid, bigint, uuid, timestamptz, timestamptz, date, integer, jsonb) from public, anon, authenticated;
grant execute on function public.reschedule_booking(uuid, bigint, uuid, timestamptz, timestamptz, date, integer, jsonb) to service_role;

-- A customer's own change is logged like an owner's (no user id: the customer isn't a member)
alter table public.business_activity drop constraint business_activity_via_check;
alter table public.business_activity
  add constraint business_activity_via_check check (via in ('member', 'operator', 'system', 'customer'));

-- Feeds: only the hash of the URL's token is stored, so a lost URL is reset (revoked and a new
-- one made), never shown again. One live feed per business (staff_id null) and per staff member.
alter table public.calendar_feeds add column last_fetched_at timestamptz;
create unique index calendar_feeds_one_live_idx
  on public.calendar_feeds (business_id, coalesce(staff_id, '00000000-0000-0000-0000-000000000000'::uuid))
  where revoked_at is null;

-- The reminder scan: upcoming bookings by start, ready orders included
drop index public.bookings_starts_at_idx;
create index bookings_starts_at_idx on public.bookings (starts_at)
  where status in ('pending', 'confirmed', 'ready');
