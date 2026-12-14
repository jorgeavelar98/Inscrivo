-- Phase 3: the business moves bookings through their statuses (confirm, decline, cancel,
-- complete, no-show, reopen) and records manual deposits. Members have no update policy on
-- bookings, so every change goes through this function: it checks membership, applies the change
-- only if the booking is still in the status the dashboard saw (compare-and-swap), and appends
-- to the audit trail. Which action is allowed from which status is decided in the app
-- (src/lib/booking/status.ts) and re-checked there before calling.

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
begin
  select b.business_id, b.status into v_business, v_status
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

revoke all on function public.transition_booking(uuid, text, text, jsonb, jsonb) from public, anon;
grant execute on function public.transition_booking(uuid, text, text, jsonb, jsonb) to authenticated, service_role;
