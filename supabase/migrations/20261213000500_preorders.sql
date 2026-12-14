-- Phase 4: pickup preorders.
--
-- 1. create_booking reads a preorder's window from the database (it must belong to the business,
--    be active and match the pickup time) instead of trusting a capacity sent by the caller, and
--    counts capacity in orders, not units (as Preordy did).
-- 2. transition_booking re-checks the window's capacity when a preorder comes back to life
--    (reopen), under the same lock as create_booking.
-- 3. adjust_booking_price: the business sets an order's final price (quotes and "from" prices).
--    Server-only, like transition_booking after 20261213000400.

create or replace function public.create_booking(p jsonb)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_business uuid := (p ->> 'business_id')::uuid;
  v_type text := p ->> 'type';
  v_staff uuid := nullif(p ->> 'staff_id', '')::uuid;
  v_window uuid := nullif(p ->> 'pickup_window_id', '')::uuid;
  v_starts timestamptz := nullif(p ->> 'starts_at', '')::timestamptz;
  v_ends timestamptz := nullif(p ->> 'ends_at', '')::timestamptz;
  v_local_date date := nullif(p ->> 'local_date', '')::date;
  v_quantity integer := coalesce((p ->> 'quantity')::integer, 1);
  v_range tstzrange;
  v_cap integer := nullif(p ->> 'daily_cap', '')::integer;
  v_count integer;
  v_id uuid;
  w record;
begin
  if v_type = 'appointment' then
    if v_staff is null or v_starts is null or v_ends is null then
      raise exception 'appointment needs staff_id, starts_at and ends_at';
    end if;
    v_range := tstzrange(
      v_starts,
      v_ends + make_interval(mins => coalesce((p ->> 'buffer_after_min')::integer, 0)),
      '[)'
    );

    -- Holds past their expiry stop blocking right away, even before the sweep job runs
    update public.bookings b
    set status = 'expired',
        audit = b.audit || jsonb_build_array(jsonb_build_object(
          'at', now(), 'actor', 'system', 'action', 'expired', 'from', 'awaiting_payment', 'to', 'expired'))
    where b.staff_id = v_staff
      and b.status = 'awaiting_payment'
      and b.hold_expires_at < now()
      and b.blocked_range && v_range;
  end if;

  if v_cap is not null and v_local_date is not null then
    perform pg_advisory_xact_lock(hashtextextended('cap:' || v_business::text || ':' || v_local_date::text, 0));
    select count(*) into v_count
    from public.bookings b
    where b.business_id = v_business
      and b.local_date = v_local_date
      and b.type = v_type
      and (b.status in ('pending', 'confirmed', 'ready', 'completed')
           or (b.status = 'awaiting_payment' and b.hold_expires_at >= now()));
    if v_count >= v_cap then
      raise exception 'DAILY_CAP_REACHED';
    end if;
  end if;

  if v_type = 'preorder' then
    if v_window is null or v_local_date is null or v_starts is null or v_ends is null then
      raise exception 'WINDOW_INVALID';
    end if;
    -- The window as it is now, never a capacity sent by the caller
    select pw.capacity, pw.weekday, pw.start_time, pw.end_time, pw.is_active, biz.timezone
      into w
    from public.pickup_windows pw
    join public.businesses biz on biz.id = pw.business_id
    where pw.id = v_window and pw.business_id = v_business;
    if not found or not w.is_active
       or extract(dow from v_local_date)::int <> w.weekday
       or v_starts <> ((v_local_date + w.start_time) at time zone w.timezone)
       or v_ends <> ((v_local_date + w.end_time) at time zone w.timezone) then
      raise exception 'WINDOW_INVALID';
    end if;

    if w.capacity is not null then
      perform pg_advisory_xact_lock(hashtextextended('window:' || v_window::text || ':' || v_local_date::text, 0));
      -- Capacity counts orders (each order takes one place, whatever its size)
      select count(*) into v_count
      from public.bookings b
      where b.pickup_window_id = v_window
        and b.local_date = v_local_date
        and (b.status in ('pending', 'confirmed', 'ready', 'completed')
             or (b.status = 'awaiting_payment' and b.hold_expires_at >= now()));
      if v_count >= w.capacity then
        raise exception 'WINDOW_FULL';
      end if;
    end if;
  end if;

  begin
    insert into public.bookings (
      business_id, reference, type, status, customer_id, staff_id, item_id, pickup_window_id,
      starts_at, ends_at, local_date, blocked_range, quantity, hold_expires_at,
      items_snapshot, pricing_snapshot, payment_snapshot, answers, customer_notes,
      manage_token_hash, policies_accepted_at, audit,
      confirmed_at
    ) values (
      v_business,
      p ->> 'reference',
      v_type,
      p ->> 'status',
      (p ->> 'customer_id')::uuid,
      v_staff,
      nullif(p ->> 'item_id', '')::uuid,
      v_window,
      v_starts,
      v_ends,
      v_local_date,
      v_range,
      v_quantity,
      nullif(p ->> 'hold_expires_at', '')::timestamptz,
      coalesce(p -> 'items_snapshot', '[]'::jsonb),
      coalesce(p -> 'pricing_snapshot', '{}'::jsonb),
      coalesce(p -> 'payment_snapshot', '{}'::jsonb),
      coalesce(p -> 'answers', '[]'::jsonb),
      p ->> 'customer_notes',
      p ->> 'manage_token_hash',
      nullif(p ->> 'policies_accepted_at', '')::timestamptz,
      coalesce(p -> 'audit', '[]'::jsonb),
      case when p ->> 'status' = 'confirmed' then now() end
    )
    returning id into v_id;
  exception when exclusion_violation then
    raise exception 'SLOT_TAKEN';
  end;

  return v_id;
end;
$$;

revoke all on function public.create_booking(jsonb) from public, anon, authenticated;
grant execute on function public.create_booking(jsonb) to service_role;

create or replace function public.transition_booking(
  p_booking_id uuid,
  p_expected_status text,
  p_to_status text,
  p_audit jsonb,
  p_payment jsonb default null
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_business uuid;
  v_status text;
  v_type text;
  v_window uuid;
  v_local_date date;
  v_capacity integer;
  v_count integer;
  v_live text[] := array['awaiting_payment', 'pending', 'confirmed', 'ready'];
begin
  select b.business_id, b.status, b.type, b.pickup_window_id, b.local_date
    into v_business, v_status, v_type, v_window, v_local_date
  from public.bookings b
  where b.id = p_booking_id
  for update;

  if v_business is null then
    raise exception 'NOT_FOUND' using errcode = 'P0002';
  end if;
  -- Members of the business; the service role is an operator in support mode
  if coalesce((select auth.jwt() ->> 'role'), '') <> 'service_role' and not private.is_business_member(v_business) then
    raise exception 'NOT_FOUND' using errcode = 'P0002';
  end if;
  if v_status <> p_expected_status then
    raise exception 'WRONG_STATUS' using errcode = 'P0001';
  end if;
  if jsonb_typeof(p_audit) <> 'object' then
    raise exception 'audit entry must be an object';
  end if;

  -- A preorder coming back (reopen) takes a place in its window again, if there is one left
  if v_type = 'preorder' and v_window is not null and v_local_date is not null
     and p_to_status = any (v_live) and not (v_status = any (v_live)) then
    select pw.capacity into v_capacity from public.pickup_windows pw where pw.id = v_window;
    if v_capacity is not null then
      perform pg_advisory_xact_lock(hashtextextended('window:' || v_window::text || ':' || v_local_date::text, 0));
      select count(*) into v_count
      from public.bookings b
      where b.pickup_window_id = v_window
        and b.local_date = v_local_date
        and b.id <> p_booking_id
        and (b.status in ('pending', 'confirmed', 'ready', 'completed')
             or (b.status = 'awaiting_payment' and b.hold_expires_at >= now()));
      if v_count >= v_capacity then
        raise exception 'WINDOW_FULL';
      end if;
    end if;
  end if;

  begin
    update public.bookings b
    set status = p_to_status,
        payment_snapshot = coalesce(p_payment, b.payment_snapshot),
        audit = b.audit || jsonb_build_array(p_audit),
        confirmed_at = case when p_to_status = 'confirmed' and b.status <> 'confirmed' then now() else b.confirmed_at end,
        canceled_at = case when p_to_status in ('canceled', 'declined') then now() else b.canceled_at end,
        hold_expires_at = case when p_to_status = 'awaiting_payment' then b.hold_expires_at else null end
    where b.id = p_booking_id;
  exception when exclusion_violation then
    -- Reopening a booking whose time was booked by someone else meanwhile
    raise exception 'SLOT_TAKEN';
  end;
end;
$$;

revoke all on function public.transition_booking(uuid, text, text, jsonb, jsonb) from public, anon, authenticated;
grant execute on function public.transition_booking(uuid, text, text, jsonb, jsonb) to service_role;

/**
 * The business sets an order's final price. Applies only if the booking is still in the status the
 * dashboard saw (compare-and-swap). The app (src/lib/booking/prep.ts adjustPricing) computes the
 * new pricing and payment snapshots; the action checks the member's permission before calling.
 * p_adjust_cents: final total minus the customer's estimate.
 */
create or replace function public.adjust_booking_price(
  p_booking_id uuid,
  p_expected_status text,
  p_pricing jsonb,
  p_payment jsonb,
  p_adjust_cents integer,
  p_note text,
  p_audit jsonb
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_status text;
begin
  select b.status into v_status from public.bookings b where b.id = p_booking_id for update;
  if v_status is null then
    raise exception 'NOT_FOUND' using errcode = 'P0002';
  end if;
  if v_status <> p_expected_status then
    raise exception 'WRONG_STATUS' using errcode = 'P0001';
  end if;
  if jsonb_typeof(p_pricing) <> 'object' or jsonb_typeof(p_payment) <> 'object' or jsonb_typeof(p_audit) <> 'object' then
    raise exception 'pricing, payment and audit must be objects';
  end if;

  update public.bookings b
  set pricing_snapshot = p_pricing,
      payment_snapshot = p_payment,
      price_adjustment_cents = p_adjust_cents,
      adjustment_note = nullif(p_note, ''),
      audit = b.audit || jsonb_build_array(p_audit)
  where b.id = p_booking_id;
end;
$$;

revoke all on function public.adjust_booking_price(uuid, text, jsonb, jsonb, integer, text, jsonb) from public, anon, authenticated;
grant execute on function public.adjust_booking_price(uuid, text, jsonb, jsonb, integer, text, jsonb) to service_role;
