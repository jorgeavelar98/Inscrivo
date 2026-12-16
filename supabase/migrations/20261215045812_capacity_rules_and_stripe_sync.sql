-- Phase 5 review, second round (2026-12-15). Three rules move into one place each:
--
-- 1. Capacity: private.place_conflict is the only place that decides whether a booking may take
--    a place (the daily cap for appointments, the pickup window for orders), and
--    private.holds_place the only definition of a booking that holds one. create_booking,
--    transition_booking (reopen) and record_card_payment (a payment after the hold ended) all
--    call it. The daily cap comes from the business's settings, never from the caller (the
--    preorder fix: a late card payment for an order was checked against the appointments' cap).
--    An owner reopening a booking overrides the daily cap but not a window's capacity.
-- 2. Stripe state: what we store about a refund or dispute is read from Stripe, never taken from
--    an event, and each row keeps when that read started (stripe_synced_at), so a read older than
--    the stored one changes nothing. Disputes get their own table (a charge can have several);
--    payments.dispute_status stays as the deposit's summary for lists and badges.
-- 3. Stripe event inbox: each event stores the Stripe object it names (resource_kind,
--    resource_id) and its own retry schedule (next_attempt_at, dead_at). The tick replays due
--    events oldest first by syncing that object again; no event is ever skipped without being
--    rescheduled or given up on.

-- ── 1. Capacity ─────────────────────────────────────────────────────────────────────────────────

/** A booking that holds its place (in its slot, its day's cap and its pickup window). */
create or replace function private.holds_place(p_status text, p_hold_expires_at timestamptz)
returns boolean
language sql
stable
set search_path = ''
as $$
  select p_status in ('pending', 'confirmed', 'ready', 'completed')
    or (p_status = 'awaiting_payment' and p_hold_expires_at >= now());
$$;

/**
 * Why a booking of this type can't take a place on that day, or null if it can, not counting
 * p_exclude (the booking itself, when it comes back). Takes the same advisory locks as every
 * other caller, so two callers can't both take the last place:
 *   appointment: the business's daily cap (booking_settings.dailyCap), unless p_by_owner
 *                -> 'DAILY_CAP_REACHED'
 *   preorder:    its pickup window's capacity, counted in orders -> 'WINDOW_FULL'
 * The booking flows mirror these counts to show availability (src/lib/booking/plan.ts,
 * src/lib/availability/pickup.ts); this function is what holds.
 */
create or replace function private.place_conflict(
  p_business uuid,
  p_type text,
  p_window uuid,
  p_local_date date,
  p_exclude uuid default null,
  p_by_owner boolean default false
)
returns text
language plpgsql
set search_path = ''
as $$
declare
  v_limit integer;
  v_count integer;
begin
  if p_local_date is null then
    return null;
  end if;

  if p_type = 'appointment' and not p_by_owner then
    select nullif(biz.booking_settings ->> 'dailyCap', '')::integer into v_limit
    from public.businesses biz where biz.id = p_business;
    if v_limit is not null then
      perform pg_advisory_xact_lock(hashtextextended('cap:' || p_business::text || ':' || p_local_date::text, 0));
      select count(*) into v_count
      from public.bookings x
      where x.business_id = p_business and x.local_date = p_local_date and x.type = 'appointment'
        and x.id is distinct from p_exclude
        and private.holds_place(x.status, x.hold_expires_at);
      if v_count >= v_limit then
        return 'DAILY_CAP_REACHED';
      end if;
    end if;
  elsif p_type = 'preorder' and p_window is not null then
    select pw.capacity into v_limit from public.pickup_windows pw where pw.id = p_window;
    if v_limit is not null then
      perform pg_advisory_xact_lock(hashtextextended('window:' || p_window::text || ':' || p_local_date::text, 0));
      -- Each order takes one place, whatever its size
      select count(*) into v_count
      from public.bookings x
      where x.pickup_window_id = p_window and x.local_date = p_local_date
        and x.id is distinct from p_exclude
        and private.holds_place(x.status, x.hold_expires_at);
      if v_count >= v_limit then
        return 'WINDOW_FULL';
      end if;
    end if;
  end if;
  return null;
end;
$$;

revoke all on function private.holds_place(text, timestamptz) from public, anon, authenticated;
revoke all on function private.place_conflict(uuid, text, uuid, date, uuid, boolean) from public, anon, authenticated;

/**
 * Creates a booking (customer flows, service role only). Capacity is private.place_conflict's
 * (the payload's daily_cap, sent by older code, is ignored); a preorder's window must belong to
 * the business, be active and match the pickup time; an appointment's time is guarded by the
 * bookings_no_overlap exclusion constraint.
 */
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
  v_conflict text;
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

  if v_type = 'preorder' then
    if v_window is null or v_local_date is null or v_starts is null or v_ends is null then
      raise exception 'WINDOW_INVALID';
    end if;
    -- The window as it is now, never anything sent by the caller
    select pw.weekday, pw.start_time, pw.end_time, pw.is_active, biz.timezone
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
  end if;

  v_conflict := private.place_conflict(v_business, v_type, v_window, v_local_date);
  if v_conflict is not null then
    raise exception '%', v_conflict;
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

/**
 * Moves a booking to another status if it is still in the one the caller saw (compare-and-swap).
 * Server only: the app checks the member's permission and the transition first. A booking coming
 * back to life (reopen, an owner's action) takes its place again: its window must have room
 * (private.place_conflict with p_by_owner, so the owner overrides their own daily cap), and its
 * time must still be free (SLOT_TAKEN).
 */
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
  b record;
  v_conflict text;
  v_live text[] := array['awaiting_payment', 'pending', 'confirmed', 'ready'];
begin
  select x.business_id, x.status, x.type, x.pickup_window_id, x.local_date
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
    where x.id = p_booking_id;
  exception when exclusion_violation then
    -- Reopening a booking whose time was booked by someone else meanwhile
    raise exception 'SLOT_TAKEN';
  end;
end;
$$;

revoke all on function public.transition_booking(uuid, text, text, jsonb, jsonb) from public, anon, authenticated;
grant execute on function public.transition_booking(uuid, text, text, jsonb, jsonb) to service_role;

-- ── Card payments ───────────────────────────────────────────────────────────────────────────────
/**
 * Applies a paid Checkout session to its booking. Safe to call any number of times, from the
 * webhook, the success page and the reconcile job, in any order:
 *   awaiting_payment  -> statusAfterPayment (pending or confirmed): 'paid'
 *   expired, or awaiting_payment past its hold
 *                     -> back to statusAfterPayment if the slot, daily cap and pickup window still
 *                        allow it (private.place_conflict): 'reinstated' / 'paid', otherwise
 *                        'needs_refund'
 *   pending/confirmed/ready/completed with exactly the deposit still owed (pay later) and a final
 *                        price: 'paid'; a pending booking confirms when its statusAfterPayment
 *                        says so
 *   anything else (canceled, declined, deposit already paid, an estimate): 'needs_refund'
 *   the same session again: 'duplicate' (with `from`, so the caller can finish what follows a
 *                        payment, such as its emails), or 'needs_refund' again while money that
 *                        wasn't applied hasn't all been set aside for refunds
 * needs_refund carries due_cents: the amount not yet set aside for refunds, to refund now.
 * The payments row was written when the session was created, so the amount is checked against
 * what the server asked for, never against anything the customer sent.
 *
 * p: { booking_id, business_id, livemode, account_id, session_id, payment_intent_id, charge_id,
 *      amount_cents, currency, application_fee_cents }
 */
create or replace function public.record_card_payment(p jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_booking_id uuid := (p ->> 'booking_id')::uuid;
  v_business uuid := (p ->> 'business_id')::uuid;
  v_amount integer := (p ->> 'amount_cents')::integer;
  v_currency text := lower(coalesce(p ->> 'currency', ''));
  b record;
  pay record;
  v_snapshot jsonb;
  v_to text;
  v_reason text;
  v_hold_over boolean;
begin
  select * into b from public.bookings where id = v_booking_id and business_id = v_business for update;
  if not found then
    raise exception 'NOT_FOUND' using errcode = 'P0002';
  end if;

  select * into pay from public.payments where stripe_checkout_session_id = p ->> 'session_id' for update;
  if not found then
    return jsonb_build_object('outcome', 'unknown_session');
  end if;
  if pay.booking_id <> v_booking_id or pay.business_id <> v_business
     or pay.livemode <> (p ->> 'livemode')::boolean
     or pay.stripe_account_id is distinct from (p ->> 'account_id') then
    return jsonb_build_object('outcome', 'mismatch');
  end if;
  if pay.status = 'succeeded' or pay.status = 'refunded' then
    -- Money that wasn't applied keeps asking for its refund until all of it is set aside (an
    -- earlier refund may have failed, or never been asked for)
    if pay.unapplied_reason is not null and private.refund_reserved_cents(pay.id) < pay.amount_cents then
      return jsonb_build_object('outcome', 'needs_refund', 'reason', pay.unapplied_reason, 'status', b.status, 'payment_id', pay.id,
        'due_cents', pay.amount_cents - private.refund_reserved_cents(pay.id));
    end if;
    return jsonb_build_object(
      'outcome', 'duplicate', 'status', b.status, 'payment_id', pay.id,
      'applied', pay.unapplied_reason is null,
      -- Where this payment took the booking from (its audit entry)
      'from', (select e ->> 'from' from jsonb_array_elements(b.audit) e
               where e ->> 'action' = 'payment_received' and e ->> 'payment_id' = pay.id::text
               limit 1));
  end if;

  v_snapshot := b.payment_snapshot;
  v_to := coalesce(v_snapshot ->> 'statusAfterPayment', 'confirmed');
  if v_to not in ('pending', 'confirmed') then
    v_to := 'confirmed';
  end if;

  -- A hold past its end no longer counts toward the day or the window (create_booking skips it),
  -- even before the sweep marks it expired: its place may have gone to someone else
  v_hold_over := b.status = 'expired'
    or (b.status = 'awaiting_payment' and b.hold_expires_at is not null and b.hold_expires_at < now());

  if v_amount is distinct from pay.amount_cents or v_currency <> pay.currency then
    v_reason := 'amount_mismatch';
  elsif v_hold_over then
    -- The hold ran out before the money arrived: take the place back if it is still free
    if private.place_conflict(v_business, b.type, b.pickup_window_id, b.local_date, b.id) is not null then
      v_reason := 'hold_lost';
    end if;
  elsif b.status = 'awaiting_payment' then
    v_reason := null;
  elsif b.status in ('pending', 'confirmed', 'ready', 'completed') then
    -- Paying later by card: only while exactly the deposit is still owed on a final price (an
    -- estimate's deposit is asked for once the business sets the price)
    if coalesce(v_snapshot ->> 'depositStatus', '') <> 'awaiting' then
      v_reason := 'already_paid';
    elsif coalesce((b.pricing_snapshot ->> 'isEstimate')::boolean, false) then
      v_reason := 'estimate';
    elsif v_amount <> coalesce((v_snapshot ->> 'depositCents')::integer, 0) - coalesce((v_snapshot ->> 'paidCents')::integer, 0) then
      v_reason := 'amount_mismatch';
    end if;
  else
    v_reason := 'booking_' || b.status;
  end if;

  update public.payments
  set status = 'succeeded',
      amount_cents = v_amount,
      stripe_payment_intent_id = nullif(p ->> 'payment_intent_id', ''),
      stripe_charge_id = nullif(p ->> 'charge_id', ''),
      application_fee_cents = coalesce((p ->> 'application_fee_cents')::integer, 0),
      unapplied_reason = v_reason
  where id = pay.id;

  if v_reason is not null then
    return jsonb_build_object('outcome', 'needs_refund', 'reason', v_reason, 'status', b.status, 'payment_id', pay.id, 'due_cents', v_amount);
  end if;

  v_snapshot := v_snapshot || jsonb_build_object(
    'method', 'card',
    'depositStatus', 'paid',
    'paidCents', coalesce((v_snapshot ->> 'paidCents')::integer, 0) + v_amount
  );

  if b.status in ('awaiting_payment', 'expired') then
    begin
      update public.bookings x
      set status = v_to,
          payment_snapshot = v_snapshot,
          hold_expires_at = null,
          confirmed_at = case when v_to = 'confirmed' then now() else x.confirmed_at end,
          audit = x.audit || jsonb_build_array(jsonb_build_object(
            'at', now(), 'actor', 'system', 'action', 'payment_received', 'from', b.status, 'to', v_to,
            'payment_id', pay.id))
      where x.id = b.id;
    exception when exclusion_violation then
      -- Someone else booked the time after the hold ran out
      update public.payments set unapplied_reason = 'hold_lost' where id = pay.id;
      return jsonb_build_object('outcome', 'needs_refund', 'reason', 'hold_lost', 'status', b.status, 'payment_id', pay.id, 'due_cents', v_amount);
    end;
    return jsonb_build_object(
      'outcome', case when b.status = 'expired' then 'reinstated' else 'paid' end,
      'from', b.status, 'status', v_to, 'payment_id', pay.id);
  end if;

  -- Paid later: a booking waiting only for its deposit confirms when the business confirms
  -- automatically (statusAfterPayment, set when it was placed); otherwise its status stays
  v_to := case
    when b.status = 'pending' and b.payment_snapshot ->> 'statusAfterPayment' = 'confirmed' then 'confirmed'
    else b.status
  end;
  update public.bookings x
  set payment_snapshot = v_snapshot,
      confirmed_at = case when v_to = 'confirmed' and b.status = 'pending' then now() else x.confirmed_at end,
      status = v_to,
      audit = x.audit || jsonb_build_array(jsonb_build_object(
        'at', now(), 'actor', 'system', 'action', 'payment_received', 'from', b.status, 'to', v_to,
        'payment_id', pay.id))
  where x.id = b.id;
  return jsonb_build_object('outcome', 'paid', 'from', b.status, 'status', v_to, 'payment_id', pay.id);
end;
$$;

-- ── 2. Stripe state ─────────────────────────────────────────────────────────────────────────────

-- When the Stripe read behind a refund row started (settle_refund ignores older reads)
alter table public.payments add column stripe_synced_at timestamptz;

/**
 * A customer's dispute of a card deposit, as Stripe last reported it. A charge can be disputed
 * more than once (Stripe: "a single payment can have multiple disputes"), so each dispute is its
 * own row; the deposit's dispute_status summarizes them. Written by settle_dispute only.
 */
create table public.payment_disputes (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses (id) on delete cascade,
  payment_id uuid not null references public.payments (id) on delete cascade,
  stripe_dispute_id text not null unique,
  livemode boolean not null,
  -- Stripe's status: warning_needs_response, needs_response, under_review, won, lost, ...
  status text not null,
  reason text,
  amount_cents integer not null check (amount_cents >= 0),
  currency text not null,
  -- When the business must respond by (evidence_details.due_by)
  due_by timestamptz,
  stripe_synced_at timestamptz not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index payment_disputes_payment_idx on public.payment_disputes (payment_id);
create index payment_disputes_business_idx on public.payment_disputes (business_id, created_at desc);
call private.apply_tenant_policies('public.payment_disputes', 'members', false);

/**
 * Stripe's dispute statuses in which the dispute is still going: the business may have to
 * respond, or is waiting for the outcome. Mirrored by OPEN_DISPUTES in src/lib/payments/summary.ts.
 */
create or replace function private.dispute_open(p_status text)
returns boolean
language sql
immutable
set search_path = ''
as $$
  select p_status in ('warning_needs_response', 'warning_under_review', 'needs_response', 'under_review',
                      'appeal_needs_response', 'appeal_under_review');
$$;

revoke all on function private.dispute_open(text) from public, anon, authenticated;

/**
 * Records a dispute as Stripe reports it now, for the deposit paid by that payment intent on that
 * account (within the business), and keeps the deposit's dispute_status in step: the newest open
 * dispute, otherwise the newest one. Idempotent; a read older than the stored one is ignored
 * ('stale'), as in settle_refund. Answers what changed, so the caller logs and emails once:
 *   opened: this dispute is new to us; closed: it has just left the open statuses, or its outcome
 *   changed (Stripe can turn a lost dispute into a won one).
 * p: { business_id, account_id, livemode, payment_intent_id, stripe_dispute_id, status, reason,
 *      amount_cents, currency, due_by, fetched_at }
 */
create or replace function public.settle_dispute(p jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_fetched timestamptz := coalesce(nullif(p ->> 'fetched_at', '')::timestamptz, now());
  v_status text := p ->> 'status';
  dep record;
  v_prev_id uuid;
  v_prev_payment uuid;
  v_prev_status text;
  v_prev_synced timestamptz;
  v_id uuid;
  v_summary text;
begin
  if coalesce(v_status, '') = '' or coalesce(p ->> 'stripe_dispute_id', '') = '' then
    raise exception 'dispute needs stripe_dispute_id and status';
  end if;

  select * into dep from public.payments d
  where d.business_id = (p ->> 'business_id')::uuid
    and d.stripe_account_id = p ->> 'account_id'
    and d.stripe_payment_intent_id = p ->> 'payment_intent_id'
    and d.kind = 'deposit'
  for update;
  if not found then
    return jsonb_build_object('outcome', 'unknown_payment');
  end if;
  if dep.livemode <> (p ->> 'livemode')::boolean then
    return jsonb_build_object('outcome', 'mismatch');
  end if;

  select d.id, d.payment_id, d.status, d.stripe_synced_at
    into v_prev_id, v_prev_payment, v_prev_status, v_prev_synced
  from public.payment_disputes d where d.stripe_dispute_id = p ->> 'stripe_dispute_id' for update;
  if v_prev_id is not null and v_prev_payment <> dep.id then
    return jsonb_build_object('outcome', 'mismatch');
  end if;
  if v_prev_id is not null and v_prev_synced > v_fetched then
    return jsonb_build_object('outcome', 'stale', 'dispute_row_id', v_prev_id, 'booking_id', dep.booking_id);
  end if;

  insert into public.payment_disputes as x (
    business_id, payment_id, stripe_dispute_id, livemode, status, reason, amount_cents, currency, due_by, stripe_synced_at
  ) values (
    dep.business_id, dep.id, p ->> 'stripe_dispute_id', dep.livemode, v_status, nullif(p ->> 'reason', ''),
    coalesce((p ->> 'amount_cents')::integer, 0), lower(coalesce(nullif(p ->> 'currency', ''), dep.currency)),
    nullif(p ->> 'due_by', '')::timestamptz, v_fetched
  )
  on conflict (stripe_dispute_id) do update
    set status = excluded.status,
        reason = excluded.reason,
        amount_cents = excluded.amount_cents,
        due_by = excluded.due_by,
        stripe_synced_at = excluded.stripe_synced_at,
        updated_at = now()
  returning x.id into v_id;

  select d.status into v_summary
  from public.payment_disputes d
  where d.payment_id = dep.id
  order by private.dispute_open(d.status) desc, d.created_at desc
  limit 1;
  update public.payments set dispute_status = v_summary where id = dep.id;

  return jsonb_build_object(
    'outcome', 'ok',
    'dispute_row_id', v_id,
    'booking_id', dep.booking_id,
    'payment_id', dep.id,
    'status', v_status,
    'previous_status', v_prev_status,
    'opened', v_prev_id is null,
    'closed', not private.dispute_open(v_status) and v_prev_status is distinct from v_status
  );
end;
$$;

revoke all on function public.settle_dispute(jsonb) from public, anon, authenticated;
grant execute on function public.settle_dispute(jsonb) to service_role;

-- Disputes recorded before this table (dispute_status only, from the event) can't be matched to a
-- Stripe dispute id here; the next event for them reads the dispute from Stripe and adds its row.

-- record_card_payment, settle_refund keep their grants (service role only)

/**
 * Records a refund's state from Stripe (our refund from reserve_refund, or one the business made
 * in its own Stripe dashboard) and updates the deposit's refunded total and the booking's payment
 * snapshot. Idempotent per Stripe refund.
 * p: { refund_row_id (optional), payment_intent_id (finds the deposit for outside refunds),
 *      stripe_refund_id, amount_cents, status: pending | succeeded | failed | canceled, livemode,
 *      fetched_at }
 * fetched_at is when the caller started reading the refund from Stripe. A row already written
 * from a later read is left alone ('stale'): two syncs that raced can't put an older state back.
 * Stripe documents no final refund status, so this is the only ordering rule.
 */
create or replace function public.settle_refund(p jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  dep record;
  ref record;
  v_dep_id uuid;
  v_ref_id uuid;
  v_row uuid := nullif(p ->> 'refund_row_id', '')::uuid;
  v_status text := p ->> 'status';
  v_fetched timestamptz := coalesce(nullif(p ->> 'fetched_at', '')::timestamptz, now());
  v_refunded integer;
  v_paid integer;
  v_total_refunded integer;
  v_was_succeeded boolean;
  b record;
  v_snapshot jsonb;
begin
  if v_status not in ('pending', 'succeeded', 'failed', 'canceled') then
    raise exception 'invalid refund status';
  end if;

  -- Find the deposit (lock it first; refund rows after)
  if v_row is not null then
    select r.refund_of into v_dep_id from public.payments r where r.id = v_row;
  end if;
  if v_dep_id is null and p ->> 'stripe_refund_id' is not null then
    select r.refund_of into v_dep_id from public.payments r where r.stripe_refund_id = p ->> 'stripe_refund_id';
  end if;
  if v_dep_id is null and p ->> 'payment_intent_id' is not null then
    select d.id into v_dep_id from public.payments d
    where d.stripe_payment_intent_id = p ->> 'payment_intent_id' and d.kind = 'deposit';
  end if;
  if v_dep_id is null then
    return jsonb_build_object('outcome', 'unknown_payment');
  end if;

  select * into dep from public.payments where id = v_dep_id;
  if dep.livemode <> (p ->> 'livemode')::boolean then
    return jsonb_build_object('outcome', 'mismatch');
  end if;
  select * into b from public.bookings where id = dep.booking_id for update;
  select * into dep from public.payments where id = v_dep_id for update;

  if v_row is not null then
    select r.id into v_ref_id from public.payments r where r.id = v_row and r.refund_of = dep.id;
  end if;
  if v_ref_id is null and p ->> 'stripe_refund_id' is not null then
    select r.id into v_ref_id from public.payments r where r.stripe_refund_id = p ->> 'stripe_refund_id' and r.refund_of = dep.id;
  end if;
  if v_ref_id is not null then
    select * into ref from public.payments where id = v_ref_id for update;
    -- A read older than the one this row already holds: an earlier state, never written back
    if ref.stripe_synced_at is not null and ref.stripe_synced_at > v_fetched then
      return jsonb_build_object('outcome', 'stale', 'refund_row_id', v_ref_id, 'booking_id', b.id,
        'business_id', dep.business_id, 'deposit_id', dep.id);
    end if;
  end if;

  if v_ref_id is null then
    -- A refund made outside Inscrivo (the business's Stripe dashboard)
    insert into public.payments (
      business_id, booking_id, provider, method, kind, amount_cents, currency, status, livemode,
      stripe_account_id, refund_of, stripe_refund_id, actor, stripe_synced_at
    ) values (
      dep.business_id, dep.booking_id, 'stripe', 'card', 'refund', (p ->> 'amount_cents')::integer, dep.currency,
      v_status, dep.livemode, dep.stripe_account_id, dep.id, p ->> 'stripe_refund_id', 'stripe', v_fetched
    )
    returning * into ref;
    v_ref_id := ref.id;
    v_was_succeeded := false;
  else
    v_was_succeeded := ref.status = 'succeeded';
    update public.payments
    set status = v_status,
        stripe_refund_id = coalesce(stripe_refund_id, p ->> 'stripe_refund_id'),
        stripe_synced_at = v_fetched
    where id = v_ref_id;
  end if;

  select coalesce(sum(r.amount_cents), 0) into v_refunded
  from public.payments r
  where r.refund_of = dep.id and r.status = 'succeeded';
  v_refunded := least(v_refunded, dep.amount_cents);
  update public.payments
  set refunded_cents = v_refunded,
      status = case when v_refunded >= amount_cents then 'refunded' else 'succeeded' end
  where id = dep.id;

  -- Money applied to the booking: its snapshot shows what came back
  if dep.unapplied_reason is null then
    select coalesce(sum(d.refunded_cents), 0) into v_total_refunded
    from public.payments d
    where d.booking_id = b.id and d.kind = 'deposit' and d.provider = 'stripe' and d.unapplied_reason is null;
    v_snapshot := b.payment_snapshot;
    v_paid := coalesce((v_snapshot ->> 'paidCents')::integer, 0);
    v_snapshot := v_snapshot || jsonb_build_object('refundedCents', least(v_total_refunded, greatest(v_paid, 0)));
    if v_paid > 0 and v_total_refunded >= v_paid then
      v_snapshot := v_snapshot || jsonb_build_object('depositStatus', 'refunded');
    end if;
    update public.bookings x
    set payment_snapshot = v_snapshot,
        audit = case when v_status = 'succeeded' and not v_was_succeeded
          then x.audit || jsonb_build_array(jsonb_build_object(
            'at', now(), 'actor', coalesce(ref.actor, 'system'), 'action', 'refunded',
            'note', (ref.amount_cents)::text))
          else x.audit end
    where x.id = b.id;
  end if;

  return jsonb_build_object(
    'outcome', 'ok',
    'refund_row_id', v_ref_id,
    'booking_id', b.id,
    'business_id', dep.business_id,
    'deposit_id', dep.id,
    'amount_cents', ref.amount_cents,
    'refunded_cents', v_refunded,
    'newly_succeeded', v_status = 'succeeded' and not v_was_succeeded
  );
end;
$$;


-- ── 3. Stripe event inbox ───────────────────────────────────────────────────────────────────────

alter table inscrivo.stripe_events
  -- The Stripe object the event is about; handling an event means syncing this object
  add column resource_kind text,
  add column resource_id text,
  -- When the tick may next try an event not processed yet (backoff after each failure)
  add column next_attempt_at timestamptz not null default now(),
  -- Given up on after too many failures (last_error says why); a new delivery from Stripe still
  -- claims it
  add column dead_at timestamptz;
drop index if exists inscrivo.stripe_events_unprocessed_idx;
create index stripe_events_due_idx on inscrivo.stripe_events (next_attempt_at)
  where processed_at is null and dead_at is null;

-- Connect events left unprocessed before events named their object can't be replayed by object;
-- card sessions are still read back by the tick (payments.reconcile_after)
update inscrivo.stripe_events
set dead_at = now(),
    last_error = left(coalesce(last_error || ' | ', '') || 'no resource recorded (before 20261215050000)', 500)
where processed_at is null and resource_kind is null and account_id is not null;

drop function public.claim_stripe_event(text, text, text, boolean, uuid);
drop function public.finish_stripe_event(text, text);

/**
 * Claims an event for handling (a webhook delivery or the tick) and returns its attempt number,
 * or null while another claim is recent (2 minutes) or once the event is processed. Each claim
 * counts an attempt and schedules the tick's retry in case this one never finishes (p_retry_at).
 */
create or replace function public.claim_stripe_event(
  p_id text,
  p_type text,
  p_account text,
  p_livemode boolean,
  p_resource_kind text,
  p_resource_id text,
  p_retry_at timestamptz
)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_attempts integer;
begin
  insert into inscrivo.stripe_events as e (
    id, type, account_id, livemode, resource_kind, resource_id, attempts, claimed_at, next_attempt_at
  )
  values (p_id, p_type, p_account, p_livemode, p_resource_kind, p_resource_id, 1, now(), p_retry_at)
  on conflict (id) do update
    set attempts = e.attempts + 1,
        claimed_at = now(),
        next_attempt_at = excluded.next_attempt_at,
        resource_kind = coalesce(e.resource_kind, excluded.resource_kind),
        resource_id = coalesce(e.resource_id, excluded.resource_id)
    where e.processed_at is null
      and (e.claimed_at is null or e.claimed_at < now() - interval '2 minutes')
  returning e.attempts into v_attempts;
  return v_attempts;
end;
$$;

/**
 * Ends a claim: processed, or failed with its error, retried at p_retry_at, and given up on
 * (dead_at) once it has had p_max_attempts attempts.
 */
create or replace function public.finish_stripe_event(
  p_id text,
  p_error text default null,
  p_retry_at timestamptz default null,
  p_max_attempts integer default 8
)
returns void
language sql
security definer
set search_path = ''
as $$
  update inscrivo.stripe_events
  set processed_at = case when p_error is null then now() end,
      last_error = case when p_error is null then null else left(p_error, 500) end,
      claimed_at = null,
      next_attempt_at = case when p_error is null then next_attempt_at else coalesce(p_retry_at, now()) end,
      dead_at = case when p_error is not null and attempts >= p_max_attempts then now() end
  where id = p_id;
$$;

/** Events in this mode the tick should try again now, longest waiting first. */
create or replace function public.due_stripe_events(p_livemode boolean, p_limit integer default 50)
returns table (id text, type text, account_id text, resource_kind text, resource_id text)
language sql
stable
security definer
set search_path = ''
as $$
  select e.id, e.type, e.account_id, e.resource_kind, e.resource_id
  from inscrivo.stripe_events e
  where e.processed_at is null and e.dead_at is null
    and e.next_attempt_at <= now()
    and e.livemode = p_livemode
    and e.account_id is not null and e.resource_kind is not null and e.resource_id is not null
  order by e.next_attempt_at
  limit p_limit;
$$;

revoke all on function public.claim_stripe_event(text, text, text, boolean, text, text, timestamptz) from public, anon, authenticated;
revoke all on function public.finish_stripe_event(text, text, timestamptz, integer) from public, anon, authenticated;
revoke all on function public.due_stripe_events(boolean, integer) from public, anon, authenticated;
grant execute on function public.claim_stripe_event(text, text, text, boolean, text, text, timestamptz) to service_role;
grant execute on function public.finish_stripe_event(text, text, timestamptz, integer) to service_role;
grant execute on function public.due_stripe_events(boolean, integer) to service_role;

-- ── Rules now inside private.place_conflict ─────────────────────────────────────────────────────

drop function private.day_cap_full(uuid, text, date, uuid);
drop function private.window_full(uuid, date, uuid);
