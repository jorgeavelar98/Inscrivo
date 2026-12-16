-- Owner changes are made on the booking as the owner saw it. Every update bumps bookings.version,
-- and transition_booking and adjust_booking_price take the version the caller read and refuse
-- (STALE) if the booking changed since: a card payment recorded while the owner changes the price
-- or marks the deposit received would otherwise be overwritten by a payment snapshot computed
-- before it, and the customer asked to pay again. The dashboard sends the version it showed, so an
-- owner's decision (cancel without a refund, say) is always made on what is there now. Both
-- return the booking's new version, so a caller can chain another change on what it just wrote.

alter table public.bookings add column version bigint not null default 1;

create function private.bump_version()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.version := old.version + 1;
  return new;
end;
$$;

create trigger bookings_version before update on public.bookings
  for each row execute function private.bump_version();

drop function public.transition_booking(uuid, text, text, jsonb, jsonb);
drop function public.adjust_booking_price(uuid, text, jsonb, jsonb, integer, text, jsonb);

create function public.transition_booking(
  p_booking_id uuid,
  p_expected_status text,
  p_to_status text,
  p_audit jsonb,
  p_payment jsonb default null,
  p_expected_version bigint default null
)
returns bigint
language plpgsql
security definer
set search_path = ''
as $$
declare
  b record;
  v_conflict text;
  v_live text[] := array['awaiting_payment', 'pending', 'confirmed', 'ready'];
  v_version bigint;
begin
  select x.business_id, x.status, x.type, x.pickup_window_id, x.local_date, x.version
    into b
  from public.bookings x
  where x.id = p_booking_id
  for update;

  if not found then
    raise exception 'NOT_FOUND' using errcode = 'P0002';
  end if;
  -- Members of the business; the service role is an operator in support mode
  if coalesce((select auth.jwt() ->> 'role'), '') <> 'service_role' and not private.is_business_member(b.business_id) then
    raise exception 'NOT_FOUND' using errcode = 'P0002';
  end if;
  if b.status <> p_expected_status then
    raise exception 'WRONG_STATUS' using errcode = 'P0001';
  end if;
  -- The booking as the caller read it: anything since (a card payment, another member) refuses
  if p_expected_version is not null and b.version <> p_expected_version then
    raise exception 'STALE' using errcode = 'P0001';
  end if;
  if jsonb_typeof(p_audit) <> 'object' then
    raise exception 'audit entry must be an object';
  end if;

  if p_to_status = any (v_live) and not (b.status = any (v_live)) then
    v_conflict := private.place_conflict(b.business_id, b.type, b.pickup_window_id, b.local_date, p_booking_id, p_by_owner => true);
    if v_conflict is not null then
      raise exception '%', v_conflict;
    end if;
  end if;

  begin
    update public.bookings x
    set status = p_to_status,
        payment_snapshot = coalesce(p_payment, x.payment_snapshot),
        audit = x.audit || jsonb_build_array(p_audit),
        confirmed_at = case when p_to_status = 'confirmed' and x.status <> 'confirmed' then now() else x.confirmed_at end,
        canceled_at = case when p_to_status in ('canceled', 'declined') then now() else x.canceled_at end,
        hold_expires_at = case when p_to_status = 'awaiting_payment' then x.hold_expires_at else null end
    where x.id = p_booking_id
    returning x.version into v_version;
  exception when exclusion_violation then
    -- Reopening a booking whose time was booked by someone else meanwhile
    raise exception 'SLOT_TAKEN';
  end;
  return v_version;
end;
$$;

revoke all on function public.transition_booking(uuid, text, text, jsonb, jsonb, bigint) from public, anon, authenticated;
grant execute on function public.transition_booking(uuid, text, text, jsonb, jsonb, bigint) to service_role;

create function public.adjust_booking_price(
  p_booking_id uuid,
  p_expected_status text,
  p_pricing jsonb,
  p_payment jsonb,
  p_adjust_cents integer,
  p_note text,
  p_audit jsonb,
  p_expected_version bigint default null
)
returns bigint
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_status text;
  v_version bigint;
begin
  select b.status, b.version into v_status, v_version from public.bookings b where b.id = p_booking_id for update;
  if v_status is null then
    raise exception 'NOT_FOUND' using errcode = 'P0002';
  end if;
  if v_status <> p_expected_status then
    raise exception 'WRONG_STATUS' using errcode = 'P0001';
  end if;
  -- The new payment snapshot was computed from the booking as the caller read it: a payment
  -- recorded since must not be overwritten
  if p_expected_version is not null and v_version <> p_expected_version then
    raise exception 'STALE' using errcode = 'P0001';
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
  where b.id = p_booking_id
  returning b.version into v_version;
  return v_version;
end;
$$;

revoke all on function public.adjust_booking_price(uuid, text, jsonb, jsonb, integer, text, jsonb, bigint) from public, anon, authenticated;
grant execute on function public.adjust_booking_price(uuid, text, jsonb, jsonb, integer, text, jsonb, bigint) to service_role;
