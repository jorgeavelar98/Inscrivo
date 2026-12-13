-- Phase 3–6: customers, bookings (appointments, preorders, quotes), payments, Stripe accounts,
-- notification log and calendar feeds.
--
-- All writes here go through server code with the service role, after Zod validation and pricing
-- in TypeScript (src/lib/booking/). The database guarantees what TypeScript cannot under
-- concurrency: no double-booked staff (exclusion constraint), daily caps and pickup capacity
-- (create_booking with transaction-scoped advisory locks).

create table public.customers (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses (id) on delete cascade,
  user_id uuid references auth.users (id) on delete set null,
  name text not null check (char_length(name) between 1 and 120),
  email extensions.citext,
  phone text check (phone is null or phone ~ '^\+[1-9][0-9]{6,14}$'),
  notes text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (email is not null or phone is not null)
);
create unique index customers_business_email on public.customers (business_id, email) where email is not null;
create unique index customers_business_phone on public.customers (business_id, phone) where phone is not null;
create index customers_user_idx on public.customers (user_id);
create trigger customers_updated_at before update on public.customers
  for each row execute function public.set_updated_at();

create table public.bookings (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses (id) on delete cascade,
  -- Short code customers can read over the phone, unique per business
  reference text not null,
  type text not null check (type in ('appointment', 'preorder', 'quote')),
  status text not null check (status in (
    'awaiting_payment', 'pending', 'confirmed', 'ready', 'completed',
    'declined', 'canceled', 'no_show', 'expired'
  )),
  customer_id uuid not null references public.customers (id) on delete restrict,
  staff_id uuid references public.staff (id) on delete set null,
  item_id uuid references public.catalog_items (id) on delete set null,
  pickup_window_id uuid references public.pickup_windows (id) on delete set null,
  starts_at timestamptz,
  ends_at timestamptz,
  -- The calendar day in the business's timezone (caps, capacity, day views)
  local_date date,
  -- [starts_at, ends_at + buffer): the time the staff member is unavailable
  blocked_range tstzrange,
  -- Units for pickup capacity (sum of item quantities)
  quantity integer not null default 1 check (quantity > 0),
  hold_expires_at timestamptz,
  -- Frozen at booking time so later catalog edits don't change history
  items_snapshot jsonb not null default '[]'::jsonb,
  pricing_snapshot jsonb not null default '{}'::jsonb,
  payment_snapshot jsonb not null default '{}'::jsonb,
  answers jsonb not null default '[]'::jsonb,
  price_adjustment_cents integer,
  adjustment_note text,
  customer_notes text,
  internal_notes text,
  -- Append-only [{ at, actor, action, from, to, note }]
  audit jsonb not null default '[]'::jsonb,
  manage_token_hash text unique,
  policies_accepted_at timestamptz,
  confirmed_at timestamptz,
  canceled_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (business_id, reference),
  check (ends_at is null or starts_at is null or ends_at > starts_at),
  check (type <> 'appointment' or (staff_id is not null or status in ('canceled', 'declined', 'expired', 'completed', 'no_show'))),
  -- The double-booking guard
  constraint bookings_no_overlap exclude using gist (staff_id with =, blocked_range with &&)
    where (staff_id is not null and status in ('awaiting_payment', 'pending', 'confirmed'))
);
create index bookings_business_date_idx on public.bookings (business_id, local_date);
create index bookings_business_status_idx on public.bookings (business_id, status, created_at desc);
create index bookings_customer_idx on public.bookings (customer_id);
create index bookings_staff_idx on public.bookings (staff_id, starts_at);
create index bookings_item_idx on public.bookings (item_id);
create index bookings_pickup_window_idx on public.bookings (pickup_window_id, local_date);
create index bookings_holds_idx on public.bookings (hold_expires_at) where status = 'awaiting_payment';
create index bookings_starts_at_idx on public.bookings (starts_at) where status in ('pending', 'confirmed');
create trigger bookings_updated_at before update on public.bookings
  for each row execute function public.set_updated_at();

create table public.payments (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses (id) on delete cascade,
  booking_id uuid not null references public.bookings (id) on delete cascade,
  provider text not null check (provider in ('stripe', 'manual')),
  -- card | zelle | venmo | cashapp | cash
  method text not null,
  kind text not null default 'deposit' check (kind in ('deposit', 'balance', 'refund')),
  amount_cents integer not null check (amount_cents >= 0),
  currency text not null default 'usd',
  status text not null default 'pending'
    check (status in ('pending', 'succeeded', 'failed', 'canceled', 'refunded')),
  stripe_payment_intent_id text unique,
  stripe_refund_id text unique,
  note text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index payments_booking_idx on public.payments (booking_id);
create index payments_business_idx on public.payments (business_id, created_at desc);
create trigger payments_updated_at before update on public.payments
  for each row execute function public.set_updated_at();

create table public.stripe_accounts (
  business_id uuid primary key references public.businesses (id) on delete cascade,
  account_id text not null unique,
  charges_enabled boolean not null default false,
  payouts_enabled boolean not null default false,
  details_submitted boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create trigger stripe_accounts_updated_at before update on public.stripe_accounts
  for each row execute function public.set_updated_at();

create table public.notification_log (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses (id) on delete cascade,
  booking_id uuid references public.bookings (id) on delete cascade,
  -- confirmation | request_received | reminder | canceled | rescheduled | owner_new_booking | ...
  kind text not null,
  channel text not null default 'email' check (channel in ('email', 'sms')),
  recipient text not null,
  -- e.g. reminder:<booking>:24h — a second send with the same key is a no-op
  idempotency_key text not null unique,
  sent_at timestamptz,
  error text,
  created_at timestamptz not null default now()
);
create index notification_log_booking_idx on public.notification_log (booking_id);
create index notification_log_business_idx on public.notification_log (business_id, created_at desc);

create table public.calendar_feeds (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses (id) on delete cascade,
  staff_id uuid references public.staff (id) on delete cascade,
  token_hash text not null unique,
  created_by uuid references auth.users (id) on delete set null,
  revoked_at timestamptz,
  created_at timestamptz not null default now()
);
create index calendar_feeds_business_idx on public.calendar_feeds (business_id);

-- Payments for the operator's own Stripe webhook idempotency now also cover Connect events
alter table inscrivo.stripe_events add column if not exists business_id uuid references public.businesses (id) on delete set null;
alter table inscrivo.leads add column if not exists business_id uuid references public.businesses (id) on delete set null;
create index if not exists leads_business_idx on inscrivo.leads (business_id);

-- ── RLS ─────────────────────────────────────────────────────────────────────────────────────────

alter table public.customers enable row level security;
create policy customers_read on public.customers
  for select to authenticated
  using (user_id = (select auth.uid()) or private.is_business_member(business_id));

alter table public.bookings enable row level security;
create policy bookings_read on public.bookings
  for select to authenticated
  using (
    private.is_business_member(business_id)
    or exists (
      select 1 from public.customers c
      where c.id = bookings.customer_id and c.user_id = (select auth.uid())
    )
  );

call private.apply_tenant_policies('public.payments', 'members', false);
call private.apply_tenant_policies('public.stripe_accounts', 'members', false);
call private.apply_tenant_policies('public.notification_log', 'members', false);
call private.apply_tenant_policies('public.calendar_feeds', 'members', false);

-- ── create_booking ──────────────────────────────────────────────────────────────────────────────

/**
 * Inserts one booking, enforcing what only the database can enforce under concurrency.
 * Called by src/lib/booking/create.ts after it has validated input and priced the booking.
 *
 * p (jsonb): business_id, reference, type, status, customer_id, staff_id, item_id,
 *   pickup_window_id, starts_at, ends_at, local_date, buffer_after_min, quantity,
 *   hold_expires_at, items_snapshot, pricing_snapshot, payment_snapshot, answers,
 *   customer_notes, manage_token_hash, policies_accepted_at, audit,
 *   daily_cap (int, optional), capacity (int, optional)
 *
 * Raises (message = code): SLOT_TAKEN, DAILY_CAP_REACHED, WINDOW_FULL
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
  v_cap integer := nullif(p ->> 'daily_cap', '')::integer;
  v_capacity integer := nullif(p ->> 'capacity', '')::integer;
  v_count integer;
  v_id uuid;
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

  if v_type = 'preorder' and v_window is not null and v_capacity is not null then
    perform pg_advisory_xact_lock(hashtextextended('window:' || v_window::text || ':' || v_local_date::text, 0));
    select coalesce(sum(b.quantity), 0) into v_count
    from public.bookings b
    where b.pickup_window_id = v_window
      and b.local_date = v_local_date
      and (b.status in ('pending', 'confirmed', 'ready', 'completed')
           or (b.status = 'awaiting_payment' and b.hold_expires_at >= now()));
    if v_count + v_quantity > v_capacity then
      raise exception 'WINDOW_FULL';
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

-- Sweeps expired payment holds; run by the scheduled job (src/app/api/cron/tick/route.ts)
create or replace function public.expire_stale_holds()
returns setof uuid
language sql
security definer
set search_path = ''
as $$
  update public.bookings b
  set status = 'expired',
      audit = b.audit || jsonb_build_array(jsonb_build_object(
        'at', now(), 'actor', 'system', 'action', 'expired', 'from', 'awaiting_payment', 'to', 'expired'))
  where b.status = 'awaiting_payment' and b.hold_expires_at < now()
  returning b.id
$$;

revoke all on function public.expire_stale_holds() from public, anon, authenticated;
grant execute on function public.expire_stale_holds() to service_role;
