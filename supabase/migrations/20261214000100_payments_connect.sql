-- Phase 5: card deposits through Stripe Connect (direct charges on each business's account).
--
-- 1. stripe_accounts and payments carry `livemode`: a deployment on test keys and one on live keys
--    can share this database without ever reading each other's accounts or payments. A business
--    can have one account per mode, so the key becomes (business_id, livemode).
-- 2. payments gains the Stripe ids and amounts the webhook and refunds need.
-- 3. inscrivo.stripe_events gains a claim lease, attempts and the last error, for idempotent
--    webhooks and the reconcile job.
-- 4. Server-only functions make each money change one locked step:
--      claim_stripe_event / finish_stripe_event   webhook idempotency
--      record_card_payment                        a paid Checkout session -> booking paid
--      close_card_session                         an unpaid session ends -> hold released
--      reserve_refund / settle_refund             refunds, never past what was paid
-- Members keep read-only access (apply_tenant_policies 'members', no writes) from 20261212000400.

-- ── stripe_accounts ─────────────────────────────────────────────────────────────────────────────

alter table public.stripe_accounts drop constraint stripe_accounts_pkey;
alter table public.stripe_accounts
  add column livemode boolean not null default false,
  -- v2 merchant card_payments capability: active | pending | restricted | rejected | unsupported
  add column card_payments_status text,
  -- What the business still has to provide (Stripe's descriptions), due now or overdue
  add column requirements_due text[] not null default '{}',
  -- The business disconnected (or Stripe closed the account): no new card deposits
  add column disconnected_at timestamptz,
  add column created_by uuid references auth.users (id) on delete set null,
  add column synced_at timestamptz;
alter table public.stripe_accounts add primary key (business_id, livemode);

-- ── payments ────────────────────────────────────────────────────────────────────────────────────

alter table public.payments
  add column livemode boolean not null default false,
  add column stripe_account_id text,
  add column stripe_checkout_session_id text unique,
  add column stripe_charge_id text,
  add column application_fee_cents integer not null default 0 check (application_fee_cents >= 0),
  -- Refunds that went through (refund rows with status succeeded); a deposit row only
  add column refunded_cents integer not null default 0 check (refunded_cents >= 0),
  -- A refund row points at the deposit it returns money from
  add column refund_of uuid references public.payments (id) on delete cascade,
  -- Stripe's dispute status (needs_response, under_review, won, lost, ...)
  add column dispute_status text,
  -- Money received that was not applied to the booking (canceled meanwhile, hold lost, wrong
  -- amount): it must be refunded
  add column unapplied_reason text,
  -- customer | owner | operator | system | stripe
  add column actor text,
  add column actor_id uuid;
alter table public.payments add constraint payments_refunded_within check (refunded_cents <= amount_cents);
create index payments_refund_of_idx on public.payments (refund_of) where refund_of is not null;
create index payments_charge_idx on public.payments (stripe_charge_id) where stripe_charge_id is not null;
create index payments_open_card_idx on public.payments (created_at)
  where provider = 'stripe' and kind = 'deposit' and status = 'pending';

-- ── stripe_events ───────────────────────────────────────────────────────────────────────────────

alter table inscrivo.stripe_events
  add column if not exists account_id text,
  add column if not exists livemode boolean,
  add column if not exists attempts integer not null default 0,
  add column if not exists claimed_at timestamptz,
  add column if not exists last_error text;
create index if not exists stripe_events_unprocessed_idx on inscrivo.stripe_events (received_at) where processed_at is null;

-- ── Webhook idempotency ─────────────────────────────────────────────────────────────────────────

/**
 * Claims an event for processing. True when the caller should process it: it is new, or an
 * earlier attempt failed (or stalled past the 2-minute lease). False when it was processed
 * already or another delivery is processing it right now.
 */
create or replace function public.claim_stripe_event(
  p_id text, p_type text, p_account text, p_livemode boolean, p_business uuid default null
)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_claimed boolean;
begin
  insert into inscrivo.stripe_events as e (id, type, account_id, livemode, business_id, attempts, claimed_at)
  values (p_id, p_type, p_account, p_livemode, p_business, 1, now())
  on conflict (id) do update
    set attempts = e.attempts + 1,
        claimed_at = now(),
        business_id = coalesce(e.business_id, excluded.business_id)
    where e.processed_at is null
      and (e.claimed_at is null or e.claimed_at < now() - interval '2 minutes')
  returning true into v_claimed;
  return coalesce(v_claimed, false);
end;
$$;

/** Marks a claimed event processed, or records why it failed so a retry can claim it again. */
create or replace function public.finish_stripe_event(p_id text, p_error text default null)
returns void
language sql
security definer
set search_path = ''
as $$
  update inscrivo.stripe_events
  set processed_at = case when p_error is null then now() else null end,
      last_error = case when p_error is null then null else left(p_error, 500) end,
      claimed_at = null
  where id = p_id;
$$;

-- ── Card payments ───────────────────────────────────────────────────────────────────────────────

/**
 * Applies a paid Checkout session to its booking. Safe to call any number of times, from the
 * webhook, the success page and the reconcile job, in any order:
 *   awaiting_payment  -> statusAfterPayment (pending or confirmed): 'paid'
 *   expired           -> back to statusAfterPayment if the slot, daily cap and pickup window still
 *                        allow it: 'reinstated', otherwise 'needs_refund'
 *   pending/confirmed/ready/completed with the deposit still owed (pay later): 'paid'; a pending
 *                        booking confirms when its statusAfterPayment says so
 *   anything else (canceled, declined, deposit already paid): 'needs_refund'
 *   the same session again: 'duplicate'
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
  v_cap integer;
  v_capacity integer;
  v_count integer;
  v_reason text;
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
    return jsonb_build_object('outcome', 'duplicate', 'status', b.status, 'payment_id', pay.id);
  end if;

  v_snapshot := b.payment_snapshot;
  v_to := coalesce(v_snapshot ->> 'statusAfterPayment', 'confirmed');
  if v_to not in ('pending', 'confirmed') then
    v_to := 'confirmed';
  end if;

  if v_amount is distinct from pay.amount_cents or v_currency <> pay.currency then
    v_reason := 'amount_mismatch';
  elsif b.status = 'awaiting_payment' then
    v_reason := null;
  elsif b.status = 'expired' then
    -- The hold ran out before the money arrived: take the place back if it is still free
    select nullif(biz.booking_settings ->> 'dailyCap', '')::integer into v_cap
    from public.businesses biz where biz.id = v_business;
    if v_cap is not null and b.local_date is not null then
      perform pg_advisory_xact_lock(hashtextextended('cap:' || v_business::text || ':' || b.local_date::text, 0));
      select count(*) into v_count
      from public.bookings x
      where x.business_id = v_business and x.local_date = b.local_date and x.type = b.type and x.id <> b.id
        and (x.status in ('pending', 'confirmed', 'ready', 'completed')
             or (x.status = 'awaiting_payment' and x.hold_expires_at >= now()));
      if v_count >= v_cap then
        v_reason := 'hold_lost';
      end if;
    end if;
    if v_reason is null and b.type = 'preorder' and b.pickup_window_id is not null and b.local_date is not null then
      select pw.capacity into v_capacity from public.pickup_windows pw where pw.id = b.pickup_window_id;
      if v_capacity is not null then
        perform pg_advisory_xact_lock(hashtextextended('window:' || b.pickup_window_id::text || ':' || b.local_date::text, 0));
        select count(*) into v_count
        from public.bookings x
        where x.pickup_window_id = b.pickup_window_id and x.local_date = b.local_date and x.id <> b.id
          and (x.status in ('pending', 'confirmed', 'ready', 'completed')
               or (x.status = 'awaiting_payment' and x.hold_expires_at >= now()));
        if v_count >= v_capacity then
          v_reason := 'hold_lost';
        end if;
      end if;
    end if;
  elsif b.status in ('pending', 'confirmed', 'ready', 'completed') then
    -- Paying later by card: only while the deposit is still owed
    if coalesce(v_snapshot ->> 'depositStatus', '') <> 'awaiting' then
      v_reason := 'already_paid';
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
    return jsonb_build_object('outcome', 'needs_refund', 'reason', v_reason, 'status', b.status, 'payment_id', pay.id);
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
            'at', now(), 'actor', 'system', 'action', 'payment_received', 'from', b.status, 'to', v_to))
      where x.id = b.id;
    exception when exclusion_violation then
      -- Someone else booked the time after the hold ran out
      update public.payments set unapplied_reason = 'hold_lost' where id = pay.id;
      return jsonb_build_object('outcome', 'needs_refund', 'reason', 'hold_lost', 'status', b.status, 'payment_id', pay.id);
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
        'at', now(), 'actor', 'system', 'action', 'payment_received', 'from', b.status, 'to', v_to))
  where x.id = b.id;
  return jsonb_build_object('outcome', 'paid', 'from', b.status, 'status', v_to, 'payment_id', pay.id);
end;
$$;

/**
 * An unpaid Checkout session ended (expired, failed, or the customer gave up): its payments row
 * closes, and a booking still holding its slot for this session lets it go.
 * p: { session_id, payment_status: canceled | failed, booking_status: expired | canceled,
 *      actor: system | customer, reason }
 * Returns the booking's status afterwards, or null when the session is unknown.
 */
create or replace function public.close_card_session(p jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  pay record;
  v_status text;
  v_to text := coalesce(p ->> 'booking_status', 'expired');
begin
  if v_to not in ('expired', 'canceled') or coalesce(p ->> 'payment_status', 'canceled') not in ('canceled', 'failed') then
    raise exception 'invalid close';
  end if;

  select * into pay from public.payments where stripe_checkout_session_id = p ->> 'session_id';
  if not found then
    return jsonb_build_object('outcome', 'unknown_session');
  end if;
  -- Booking first, then payment: the same lock order as record_card_payment
  select b.status into v_status from public.bookings b where b.id = pay.booking_id for update;
  select * into pay from public.payments where id = pay.id for update;

  if pay.status <> 'pending' then
    return jsonb_build_object('outcome', 'already_closed', 'status', v_status, 'payment_status', pay.status);
  end if;

  update public.payments
  set status = coalesce(p ->> 'payment_status', 'canceled'), unapplied_reason = nullif(p ->> 'reason', '')
  where id = pay.id;

  if v_status = 'awaiting_payment' then
    update public.bookings b
    set status = v_to,
        hold_expires_at = null,
        canceled_at = case when v_to = 'canceled' then now() else b.canceled_at end,
        audit = b.audit || jsonb_build_array(jsonb_build_object(
          'at', now(), 'actor', coalesce(p ->> 'actor', 'system'),
          'action', case when v_to = 'canceled' then 'cancel' else 'expire' end,
          'from', 'awaiting_payment', 'to', v_to))
    where b.id = pay.booking_id;
    v_status := v_to;
  end if;
  return jsonb_build_object('outcome', 'closed', 'status', v_status, 'booking_id', pay.booking_id);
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
  select coalesce(sum(r.amount_cents), 0) into v_reserved
  from public.payments r
  where r.refund_of = dep.id and r.status in ('pending', 'succeeded');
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
 * Records a refund's state from Stripe (our refund from reserve_refund, or one the business made
 * in its own Stripe dashboard) and updates the deposit's refunded total and the booking's payment
 * snapshot. Idempotent per Stripe refund.
 * p: { refund_row_id (optional), payment_intent_id (finds the deposit for outside refunds),
 *      stripe_refund_id, amount_cents, status: pending | succeeded | failed | canceled, livemode }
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
  end if;

  if v_ref_id is null then
    -- A refund made outside Inscrivo (the business's Stripe dashboard)
    insert into public.payments (
      business_id, booking_id, provider, method, kind, amount_cents, currency, status, livemode,
      stripe_account_id, refund_of, stripe_refund_id, actor
    ) values (
      dep.business_id, dep.booking_id, 'stripe', 'card', 'refund', (p ->> 'amount_cents')::integer, dep.currency,
      v_status, dep.livemode, dep.stripe_account_id, dep.id, p ->> 'stripe_refund_id', 'stripe'
    )
    returning * into ref;
    v_ref_id := ref.id;
    v_was_succeeded := false;
  else
    v_was_succeeded := ref.status = 'succeeded';
    update public.payments
    set status = v_status,
        stripe_refund_id = coalesce(stripe_refund_id, p ->> 'stripe_refund_id')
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

-- ── Grants: the service role only ───────────────────────────────────────────────────────────────

revoke all on function public.claim_stripe_event(text, text, text, boolean, uuid) from public, anon, authenticated;
revoke all on function public.finish_stripe_event(text, text) from public, anon, authenticated;
revoke all on function public.record_card_payment(jsonb) from public, anon, authenticated;
revoke all on function public.close_card_session(jsonb) from public, anon, authenticated;
revoke all on function public.reserve_refund(uuid, integer, text, uuid, text) from public, anon, authenticated;
revoke all on function public.settle_refund(jsonb) from public, anon, authenticated;
grant execute on function public.claim_stripe_event(text, text, text, boolean, uuid) to service_role;
grant execute on function public.finish_stripe_event(text, text) to service_role;
grant execute on function public.record_card_payment(jsonb) to service_role;
grant execute on function public.close_card_session(jsonb) to service_role;
grant execute on function public.reserve_refund(uuid, integer, text, uuid, text) to service_role;
grant execute on function public.settle_refund(jsonb) to service_role;
