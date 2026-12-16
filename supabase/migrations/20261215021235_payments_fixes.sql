-- Phase 5 fixes from review (2026-12-14), on top of 20261214000100_payments_connect (already on
-- hosted):
-- 1. stripe_accounts becomes a history keyed by account_id: at most one active (not disconnected)
--    account per business and mode, and accounts a business disconnected stay, so their refunds
--    and disputes still reach the business after it connects a new one.
-- 2. payments.reconcile_after / reconcile_attempts: each pending card session carries when the
--    tick next reads it back from Stripe, with backoff, so open sessions never hold up newer ones.
-- 3. Shared rules: private.refund_reserved_cents, private.day_cap_full, private.window_full.
-- 4. record_card_payment:
--      a hold past its end is checked like an expired one (day cap, pickup window) even before the
--      sweep marks it;
--      a pay-later deposit needs a final price (not an estimate) and exactly what is owed;
--      a repeat of money not applied asks for its refund again until all of it is set aside, and
--      needs_refund carries due_cents;
--      a repeat of an applied payment returns `from` (its audit entry carries payment_id), so the
--      caller can finish what follows a payment, such as its emails.
-- 5. unapplied_refunds_due: money not applied still to refund, for the tick.

-- ── stripe_accounts ─────────────────────────────────────────────────────────────────────────────

alter table public.stripe_accounts drop constraint stripe_accounts_pkey;
alter table public.stripe_accounts drop constraint stripe_accounts_account_id_key;
alter table public.stripe_accounts add primary key (account_id);
-- One active account per business and mode; the newest row is the business's current account
create unique index stripe_accounts_active_idx on public.stripe_accounts (business_id, livemode)
  where disconnected_at is null;
create index stripe_accounts_business_idx on public.stripe_accounts (business_id, livemode, created_at desc);

-- ── payments ────────────────────────────────────────────────────────────────────────────────────

alter table public.payments
  -- A pending card session: when the tick next reads it back from Stripe, and how many times it
  -- has (src/lib/payments/reconcile.ts). Rows still open are pushed back, so they never block
  -- newer ones.
  add column reconcile_after timestamptz not null default now(),
  add column reconcile_attempts integer not null default 0;
drop index public.payments_open_card_idx;
create index payments_open_card_idx on public.payments (reconcile_after)
  where provider = 'stripe' and kind = 'deposit' and status = 'pending';
-- Money received but not applied, until refunds return all of it (unapplied_refunds_due)
create index payments_unapplied_idx on public.payments (created_at)
  where kind = 'deposit' and status = 'succeeded' and unapplied_reason is not null;
-- Refunds set aside that Stripe never answered (the tick asks again)
create index payments_unsent_refund_idx on public.payments (created_at)
  where kind = 'refund' and status = 'pending' and stripe_refund_id is null;

-- ── Shared rules ────────────────────────────────────────────────────────────────────────────────

/** Money set aside from a deposit for refunds: pending and succeeded refunds both count. */
create or replace function private.refund_reserved_cents(p_deposit_id uuid)
returns integer
language sql
stable
set search_path = ''
as $$
  select coalesce(sum(r.amount_cents), 0)::integer
  from public.payments r
  where r.refund_of = p_deposit_id and r.status in ('pending', 'succeeded');
$$;

/**
 * Whether the business's daily cap for this booking type is already reached on that day, not
 * counting p_exclude. Takes the day's lock first (the same key as create_booking), so callers
 * that then take the place can't race each other.
 */
create or replace function private.day_cap_full(p_business uuid, p_type text, p_local_date date, p_exclude uuid)
returns boolean
language plpgsql
set search_path = ''
as $$
declare
  v_cap integer;
  v_count integer;
begin
  select nullif(biz.booking_settings ->> 'dailyCap', '')::integer into v_cap
  from public.businesses biz where biz.id = p_business;
  if v_cap is null or p_local_date is null then
    return false;
  end if;
  perform pg_advisory_xact_lock(hashtextextended('cap:' || p_business::text || ':' || p_local_date::text, 0));
  select count(*) into v_count
  from public.bookings x
  where x.business_id = p_business and x.local_date = p_local_date and x.type = p_type and x.id <> p_exclude
    and (x.status in ('pending', 'confirmed', 'ready', 'completed')
         or (x.status = 'awaiting_payment' and x.hold_expires_at >= now()));
  return v_count >= v_cap;
end;
$$;

/** Whether a pickup window has no place left on that day, not counting p_exclude (same lock as create_booking). */
create or replace function private.window_full(p_window uuid, p_local_date date, p_exclude uuid)
returns boolean
language plpgsql
set search_path = ''
as $$
declare
  v_capacity integer;
  v_count integer;
begin
  if p_window is null or p_local_date is null then
    return false;
  end if;
  select pw.capacity into v_capacity from public.pickup_windows pw where pw.id = p_window;
  if v_capacity is null then
    return false;
  end if;
  perform pg_advisory_xact_lock(hashtextextended('window:' || p_window::text || ':' || p_local_date::text, 0));
  select count(*) into v_count
  from public.bookings x
  where x.pickup_window_id = p_window and x.local_date = p_local_date and x.id <> p_exclude
    and (x.status in ('pending', 'confirmed', 'ready', 'completed')
         or (x.status = 'awaiting_payment' and x.hold_expires_at >= now()));
  return v_count >= v_capacity;
end;
$$;

revoke all on function private.refund_reserved_cents(uuid) from public, anon, authenticated;
revoke all on function private.day_cap_full(uuid, text, date, uuid) from public, anon, authenticated;
revoke all on function private.window_full(uuid, date, uuid) from public, anon, authenticated;

-- ── Card payments ───────────────────────────────────────────────────────────────────────────────

/**
 * Applies a paid Checkout session to its booking. Safe to call any number of times, from the
 * webhook, the success page and the reconcile job, in any order:
 *   awaiting_payment  -> statusAfterPayment (pending or confirmed): 'paid'
 *   expired, or awaiting_payment past its hold
 *                     -> back to statusAfterPayment if the slot, daily cap and pickup window still
 *                        allow it: 'reinstated' / 'paid', otherwise 'needs_refund'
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
    if private.day_cap_full(v_business, b.type, b.local_date, b.id)
       or (b.type = 'preorder' and private.window_full(b.pickup_window_id, b.local_date, b.id)) then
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

-- ── Refunds ─────────────────────────────────────────────────────────────────────────────────────

/**
 * Sets money aside for a refund before Stripe is asked, so two refunds at once can never return
 * more than was paid: pending and succeeded refunds both count. Returns the refund row's id, used
 * as the Stripe idempotency key and in the refund's metadata.
 */
create or replace function public.reserve_refund(
  p_payment_id uuid, p_amount integer, p_actor text, p_actor_id uuid default null, p_note text default null
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  dep record;
  v_reserved integer;
  v_id uuid;
begin
  select * into dep from public.payments where id = p_payment_id for update;
  if not found or dep.provider <> 'stripe' or dep.kind <> 'deposit' then
    raise exception 'NOT_FOUND' using errcode = 'P0002';
  end if;
  if dep.status not in ('succeeded', 'refunded') then
    raise exception 'NOT_REFUNDABLE';
  end if;
  v_reserved := private.refund_reserved_cents(dep.id);
  if p_amount is null or p_amount <= 0 or v_reserved + p_amount > dep.amount_cents then
    raise exception 'REFUND_TOO_LARGE';
  end if;

  insert into public.payments (
    business_id, booking_id, provider, method, kind, amount_cents, currency, status, livemode,
    stripe_account_id, refund_of, actor, actor_id, note
  ) values (
    dep.business_id, dep.booking_id, 'stripe', 'card', 'refund', p_amount, dep.currency, 'pending', dep.livemode,
    dep.stripe_account_id, dep.id, p_actor, p_actor_id, nullif(left(coalesce(p_note, ''), 500), '')
  )
  returning id into v_id;
  return v_id;
end;
$$;

/**
 * Money received but not applied to its booking (record_card_payment's needs_refund) that hasn't
 * all been set aside for refunds yet, oldest first: the tick refunds what is due. A deposit whose
 * refund Stripe refused p_max_failures times stops being retried (each failed refund row counts);
 * Payments → History shows it with its failed refunds.
 */
create or replace function public.unapplied_refunds_due(p_livemode boolean, p_limit integer default 50, p_max_failures integer default 5)
returns table (
  payment_id uuid, business_id uuid, booking_id uuid, stripe_account_id text,
  payment_intent_id text, unapplied_reason text, due_cents integer
)
language sql
stable
security definer
set search_path = ''
as $$
  select d.id, d.business_id, d.booking_id, d.stripe_account_id, d.stripe_payment_intent_id,
         d.unapplied_reason, d.amount_cents - private.refund_reserved_cents(d.id)
  from public.payments d
  where d.kind = 'deposit' and d.status = 'succeeded' and d.unapplied_reason is not null
    and d.provider = 'stripe' and d.livemode = p_livemode
    and d.stripe_account_id is not null and d.stripe_payment_intent_id is not null
    and private.refund_reserved_cents(d.id) < d.amount_cents
    and (select count(*) from public.payments r
         where r.refund_of = d.id and r.status in ('failed', 'canceled')) < p_max_failures
  order by d.created_at
  limit p_limit;
$$;

-- ── Grants: the service role only ───────────────────────────────────────────────────────────────
-- (record_card_payment and reserve_refund keep theirs from 20261214000100)

revoke all on function public.unapplied_refunds_due(boolean, integer, integer) from public, anon, authenticated;
grant execute on function public.unapplied_refunds_due(boolean, integer, integer) to service_role;
