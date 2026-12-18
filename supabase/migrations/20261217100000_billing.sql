-- Phase 8: businesses pay Inscrivo (PLAN.md "Phase 8"). Plans become basic / standard / pro / custom
-- plus a `demo` billing state; subscriptions are read from Stripe and stored (billing_subscriptions);
-- an overdue payment locks the business after its lockout days; the operator's switches live in
-- platform_settings (one row) and per business (business_billing).
--
--   public.business_billing        the business's billing state, lockout facts and operator settings
--                                  (a table of its own, not columns on businesses: a business row is
--                                  readable by anyone, its deposit fee and lock state are not)
--   public.billing_offers          what the operator offered the business (one current row)
--   public.billing_customers       the Stripe customer per business and mode (made once)
--   public.billing_subscriptions   every Stripe subscription seen, per mode
--   public.platform_settings       platform defaults (one row); public.platform_activity: who changed them
--   public.record_subscription()   the one way a subscription read from Stripe changes a business
--   public.sync_billing_locks()    the tick's step: lock what lapsed, unlock what is no longer due
--
-- Preview (test keys) and production (live keys) share one database. A subscription of either mode
-- is stored, but only one in platform_settings.billing_livemode changes a business, so a test
-- subscription made in Preview never locks or re-plans a live business.

-- ── Plans ───────────────────────────────────────────────────────────────────────────────────────

-- free and starter granted everything: that is `custom` (standard, adjusted per business) now
update public.businesses set plan = 'custom' where plan = 'free';
update public.businesses set plan = 'standard' where plan = 'starter';
update public.businesses set plan = 'custom' where plan not in ('basic', 'standard', 'pro', 'custom');
alter table public.businesses alter column plan set default 'custom';
alter table public.businesses
  add constraint businesses_plan_check check (plan in ('basic', 'standard', 'pro', 'custom'));

-- ── Platform settings ───────────────────────────────────────────────────────────────────────────

create table public.platform_settings (
  -- One row, ever
  id boolean primary key default true check (id),
  -- Days of warning between a payment going overdue and the lock; a business may override it
  lockout_days integer not null default 14 check (lockout_days between 0 and 365),
  -- Whether a locked business's public site answers like a suspended one; a business may override it
  lock_takes_site_down boolean not null default false,
  -- Stripe Tax on subscription checkouts: off until the operator turns it on
  stripe_tax boolean not null default false,
  -- The Stripe mode whose subscriptions change businesses (hosted: live; the local seed: test)
  billing_livemode boolean not null default true,
  updated_at timestamptz not null default now(),
  updated_by text
);
insert into public.platform_settings default values;

create table public.platform_activity (
  id uuid primary key default gen_random_uuid(),
  actor_email text,
  -- Dotted verb, e.g. platform.settings
  action text not null,
  details jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);
create index platform_activity_created_idx on public.platform_activity (created_at desc);

-- Operators only, through the service role: no policies, no client privileges
alter table public.platform_settings enable row level security;
alter table public.platform_activity enable row level security;
revoke all on public.platform_settings, public.platform_activity from anon, authenticated;

-- ── The business's billing ──────────────────────────────────────────────────────────────────────

create table public.business_billing (
  business_id uuid primary key references public.businesses (id) on delete cascade,
  -- demo: free, no end date, never locked. offered: a plan is set for it. subscribed: the lockout
  -- rule applies. comped: billing waived. Only record_subscription makes a business subscribed.
  billing_state text not null default 'demo' check (billing_state in ('demo', 'offered', 'subscribed', 'comped')),
  -- When a payment first went overdue (kept until the business is live again)
  billing_lapse_at timestamptz,
  -- Set by sync_billing_locks once the lockout days have passed; cleared as soon as it is live
  locked_at timestamptz,
  -- Operator settings: null uses the platform default
  lockout_days integer check (lockout_days between 0 and 365),
  lock_takes_site_down boolean,
  -- Inscrivo's cut of each card deposit, in basis points (100 = 1%), taken as Connect's
  -- application_fee_amount; 0 is no fee
  deposit_fee_bps integer not null default 0 check (deposit_fee_bps between 0 and 2500),
  updated_at timestamptz not null default now()
);

create trigger business_billing_updated_at before update on public.business_billing
  for each row execute function public.set_updated_at();

insert into public.business_billing (business_id) select id from public.businesses;

create function private.create_business_billing()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  insert into public.business_billing (business_id) values (new.id) on conflict do nothing;
  return null;
end;
$$;
create trigger businesses_billing_row after insert on public.businesses
  for each row execute function private.create_business_billing();

call private.apply_tenant_policies('public.business_billing', 'members', false);

-- A lock or unlock changes what reminders may go out: look at the business's bookings again
create function private.mark_business_billing_reminders()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  update public.booking_reminders r
  set due_at = now(), revision = r.revision + 1
  from public.bookings b
  where r.business_id = new.business_id
    and b.id = r.booking_id
    and b.starts_at > now();
  return null;
end;
$$;
create trigger business_billing_reminders after update of locked_at on public.business_billing
  for each row when ((old.locked_at is null) is distinct from (new.locked_at is null))
  execute function private.mark_business_billing_reminders();

-- ── Offers ──────────────────────────────────────────────────────────────────────────────────────

create table public.billing_offers (
  id uuid primary key default gen_random_uuid(),
  -- One current offer per business
  business_id uuid not null unique references public.businesses (id) on delete cascade,
  plan text not null check (plan in ('basic', 'standard', 'pro', 'custom')),
  -- Custom only (integer cents); a fixed plan's prices are Stripe's, found by lookup key
  monthly_cents integer check (monthly_cents between 100 and 1000000),
  setup_cents integer check (setup_cents between 1 and 1000000),
  -- Bumped on every change, so a checkout started on an older offer is recognizable
  version integer not null default 1,
  created_by text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint billing_offers_amounts check (
    (plan = 'custom' and monthly_cents is not null)
    or (plan <> 'custom' and monthly_cents is null and setup_cents is null)
  )
);
create trigger billing_offers_updated_at before update on public.billing_offers
  for each row execute function public.set_updated_at();

-- ── Stripe customers and subscriptions ──────────────────────────────────────────────────────────

create table public.billing_customers (
  business_id uuid not null references public.businesses (id) on delete cascade,
  livemode boolean not null,
  stripe_customer_id text not null unique,
  created_at timestamptz not null default now(),
  primary key (business_id, livemode)
);

create table public.billing_subscriptions (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses (id) on delete cascade,
  livemode boolean not null,
  stripe_customer_id text not null,
  stripe_subscription_id text not null,
  stripe_price_id text,
  -- The plan the subscription was made for (its metadata, else its price's lookup key)
  plan text check (plan in ('basic', 'standard', 'pro', 'custom')),
  monthly_cents integer,
  currency text not null default 'usd',
  status text not null,
  stripe_created_at timestamptz not null,
  current_period_end timestamptz,
  -- A scheduled cancellation (at period end, or on a date)
  cancel_at timestamptz,
  ended_at timestamptz,
  -- When the overdue clock for this subscription starts (src/lib/billing/lapse.ts, lapseSince)
  lapse_since timestamptz,
  offer_id uuid references public.billing_offers (id) on delete set null,
  -- When Stripe's read began: of two reads that race, the older one changes nothing
  stripe_synced_at timestamptz not null,
  -- When the tick reads it again if no event has (events can be lost); pushed back before each
  -- read, with backoff, so a subscription that fails to read never holds up the others
  reconcile_after timestamptz not null default now() + interval '6 hours',
  reconcile_attempts integer not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (livemode, stripe_subscription_id)
);
create index billing_subscriptions_business_idx on public.billing_subscriptions (business_id, livemode);
create index billing_subscriptions_reconcile_idx on public.billing_subscriptions (reconcile_after)
  where status not in ('canceled', 'incomplete_expired');
create trigger billing_subscriptions_updated_at before update on public.billing_subscriptions
  for each row execute function public.set_updated_at();

-- Owners and admins read their own business's offer and subscriptions; the service role writes
alter table public.billing_offers enable row level security;
alter table public.billing_subscriptions enable row level security;
alter table public.billing_customers enable row level security;
create policy billing_offers_read_admins on public.billing_offers
  for select to authenticated using (private.is_business_admin(business_id));
create policy billing_subscriptions_read_admins on public.billing_subscriptions
  for select to authenticated using (private.is_business_admin(business_id));
revoke insert, update, delete on public.business_billing, public.billing_offers, public.billing_subscriptions from anon, authenticated;
revoke all on public.billing_customers from anon, authenticated;
revoke all on public.billing_offers, public.billing_subscriptions, public.business_billing from anon;

-- ── Which subscription is current ───────────────────────────────────────────────────────────────

-- The same ranking as src/lib/billing/current.ts (tests/db/billing.test.ts checks them together):
-- live, then overdue, then not yet paid, then ended; the oldest first among those that bill (a
-- second payment never replaces the one on file), the newest among the rest, then by id
create function private.subscription_rank(p_status text)
returns integer
language sql
immutable
set search_path = ''
as $$
  select case p_status
    when 'active' then 0 when 'trialing' then 0
    when 'past_due' then 1 when 'unpaid' then 1 when 'paused' then 1
    when 'canceled' then 3
    else 2
  end
$$;

create function private.current_subscription(p_business uuid, p_livemode boolean)
returns public.billing_subscriptions
language sql
stable
set search_path = ''
as $$
  select s.* from public.billing_subscriptions s
  where s.business_id = p_business and s.livemode = p_livemode
  order by
    private.subscription_rank(s.status),
    case when private.subscription_rank(s.status) <= 1 then s.stripe_created_at end asc,
    case when private.subscription_rank(s.status) > 1 then s.stripe_created_at end desc,
    s.stripe_subscription_id collate "C" desc
  limit 1
$$;

-- Exposed for the database tests, which compare it with the TypeScript ranking
create function public.current_subscription_id(p_business uuid, p_livemode boolean)
returns text
language sql
stable
security definer
set search_path = ''
as $$
  select (private.current_subscription(p_business, p_livemode)).stripe_subscription_id
$$;

-- ── What a subscription does to its business ────────────────────────────────────────────────────

/**
 * Brings the business in line with its current subscription, as it is stored now (so the order
 * events were handled in never matters):
 * - live: subscribed, on the subscription's plan, the lapse cleared and the lock lifted at once;
 * - overdue: subscribed (it is a subscriber who owes), on its plan, the lapse clock started once and
 *   kept (the earliest wins);
 * - ended: the same clock, but only for a business that was subscribed (an abandoned checkout
 *   isn't a subscriber), from the day it ended;
 * - not yet paid, or unknown: nothing.
 * A subscription of the other Stripe mode changes nothing. The caller holds the business_billing row lock.
 */
create function private.apply_billing(p_business uuid, p_livemode boolean)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_mode boolean;
  s public.billing_subscriptions;
  effect text;
begin
  select billing_livemode into v_mode from public.platform_settings;
  if v_mode is distinct from p_livemode then
    return;
  end if;
  s := private.current_subscription(p_business, p_livemode);
  if s.id is null then
    return;
  end if;
  effect := case private.subscription_rank(s.status) when 0 then 'live' when 1 then 'lapsing' when 3 then 'ended' else 'none' end;

  if effect = 'live' then
    update public.business_billing
    set billing_state = 'subscribed', billing_lapse_at = null, locked_at = null
    where business_id = p_business;
  elsif effect = 'lapsing' then
    update public.business_billing
    set billing_state = 'subscribed', billing_lapse_at = coalesce(billing_lapse_at, s.lapse_since, now())
    where business_id = p_business;
  elsif effect = 'ended' then
    update public.business_billing
    set billing_lapse_at = coalesce(billing_lapse_at, s.lapse_since, now())
    where business_id = p_business and billing_state = 'subscribed';
  end if;

  if effect in ('live', 'lapsing') and s.plan is not null then
    update public.businesses set plan = s.plan where id = p_business and plan is distinct from s.plan;
  end if;
end;
$$;

/**
 * Stores a subscription as Stripe reports it (service role only) and applies it. `p`:
 * business_id, livemode, customer_id, subscription_id, price_id, plan, monthly_cents, currency,
 * status, created_at, current_period_end, cancel_at, ended_at, lapse_since, offer_id, synced_at
 * (when the read began). Answers { outcome: 'stale' | 'applied' | 'unknown_business', current, previous_status, previous_cancel_at, extras: [subscription ids], state_before/after, was_locked/locked }:
 * stale when a newer read of the same subscription is stored already; extras are the business's
 * other subscriptions that bill or owe a payment (never applied over the current one: the
 * operator is told).
 */
create function public.record_subscription(p jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_business uuid := (p ->> 'business_id')::uuid;
  v_livemode boolean := (p ->> 'livemode')::boolean;
  v_id uuid;
  v_before public.business_billing;
  v_after public.business_billing;
  v_current text;
  v_extras jsonb;
  v_prev text;
  v_prev_cancel timestamptz;
begin
  -- One writer per business at a time
  select * into v_before from public.business_billing where business_id = v_business for update;
  if not found then
    return jsonb_build_object('outcome', 'unknown_business');
  end if;

  select x.status, x.cancel_at into v_prev, v_prev_cancel from public.billing_subscriptions x
  where x.livemode = v_livemode and x.stripe_subscription_id = p ->> 'subscription_id';

  insert into public.billing_subscriptions as s (
    business_id, livemode, stripe_customer_id, stripe_subscription_id, stripe_price_id, plan, monthly_cents, currency,
    status, stripe_created_at, current_period_end, cancel_at, ended_at, lapse_since, offer_id, stripe_synced_at
  ) values (
    v_business, v_livemode, p ->> 'customer_id', p ->> 'subscription_id', p ->> 'price_id', p ->> 'plan',
    (p ->> 'monthly_cents')::integer, coalesce(p ->> 'currency', 'usd'),
    p ->> 'status', (p ->> 'created_at')::timestamptz, (p ->> 'current_period_end')::timestamptz,
    (p ->> 'cancel_at')::timestamptz, (p ->> 'ended_at')::timestamptz, (p ->> 'lapse_since')::timestamptz,
    nullif(p ->> 'offer_id', '')::uuid, (p ->> 'synced_at')::timestamptz
  )
  on conflict (livemode, stripe_subscription_id) do update
    set stripe_customer_id = excluded.stripe_customer_id,
        stripe_price_id = excluded.stripe_price_id,
        plan = coalesce(excluded.plan, s.plan),
        monthly_cents = excluded.monthly_cents,
        currency = excluded.currency,
        status = excluded.status,
        current_period_end = excluded.current_period_end,
        cancel_at = excluded.cancel_at,
        ended_at = excluded.ended_at,
        -- The first lapse stays; a live read clears it
        lapse_since = case when excluded.lapse_since is null then null else coalesce(s.lapse_since, excluded.lapse_since) end,
        offer_id = coalesce(excluded.offer_id, s.offer_id),
        stripe_synced_at = excluded.stripe_synced_at,
        -- A read just happened: the next scheduled one is a full interval away
        reconcile_after = now() + interval '6 hours',
        reconcile_attempts = 0
    where s.business_id = excluded.business_id and s.stripe_synced_at <= excluded.stripe_synced_at
  returning s.id into v_id;

  if v_id is null then
    return jsonb_build_object('outcome', 'stale');
  end if;

  perform private.apply_billing(v_business, v_livemode);

  select * into v_after from public.business_billing where business_id = v_business;
  v_current := (private.current_subscription(v_business, v_livemode)).stripe_subscription_id;
  select coalesce(jsonb_agg(x.stripe_subscription_id order by x.stripe_subscription_id), '[]'::jsonb) into v_extras
  from public.billing_subscriptions x
  where x.business_id = v_business and x.livemode = v_livemode
    and x.stripe_subscription_id <> v_current
    and private.subscription_rank(x.status) in (0, 1);

  return jsonb_build_object(
    'outcome', 'applied',
    'current', v_current,
    -- The subscription's status before this read (null: first time seen), for the emails
    'previous_status', v_prev,
    'previous_cancel_at', v_prev_cancel,
    'extras', v_extras,
    'state_before', v_before.billing_state,
    'state_after', v_after.billing_state,
    'was_locked', v_before.locked_at is not null,
    'locked', v_after.locked_at is not null
  );
end;
$$;

/**
 * The tick's step. Locks every subscribed business whose overdue payment has run out its
 * lockout days, and lifts the lock of one that no longer should be (more days given, comped,
 * back to demo). Each statement re-checks its own rows, so a payment landing meanwhile (which
 * clears the lapse and the lock together) is never overwritten. Answers the businesses it
 * changed, so the caller can refresh what is cached about them.
 */
create function public.sync_billing_locks(p_now timestamptz default now())
returns table (business_id uuid, locked boolean)
language plpgsql
security definer
set search_path = ''
as $$
begin
  return query
  with changed as (
    update public.business_billing bb
    set locked_at = p_now
    from public.platform_settings ps
    where bb.locked_at is null
      and bb.billing_state = 'subscribed'
      and bb.billing_lapse_at is not null
      and bb.billing_lapse_at + coalesce(bb.lockout_days, ps.lockout_days) * interval '1 day' <= p_now
    returning bb.business_id as id
  )
  select c.id, true from changed c;

  return query
  with changed as (
    update public.business_billing bb
    set locked_at = null
    from public.platform_settings ps
    where bb.locked_at is not null
      and not (
        bb.billing_state = 'subscribed'
        and bb.billing_lapse_at is not null
        and bb.billing_lapse_at + coalesce(bb.lockout_days, ps.lockout_days) * interval '1 day' <= p_now
      )
    returning bb.business_id as id
  )
  select c.id, false from changed c;
end;
$$;

revoke all on function public.record_subscription(jsonb) from public, anon, authenticated;
revoke all on function public.sync_billing_locks(timestamptz) from public, anon, authenticated;
revoke all on function public.current_subscription_id(uuid, boolean) from public, anon, authenticated;
grant execute on function public.record_subscription(jsonb) to service_role;
grant execute on function public.sync_billing_locks(timestamptz) to service_role;
grant execute on function public.current_subscription_id(uuid, boolean) to service_role;

-- ── The event inbox takes platform events (no connected account) ────────────────────────────────

-- Billing events come from the platform's own account, so they name no connected account. The
-- tick replays them like the rest; the sync decides what an event's resource kind means.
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
    and e.resource_kind is not null and e.resource_id is not null
  order by e.next_attempt_at
  limit p_limit;
$$;

-- ── Clients (/ops) ──────────────────────────────────────────────────────────────────────────────

-- New columns are appended: create or replace view keeps the old ones where they are
create or replace view inscrivo.client_overview with (security_invoker = true) as
select
  b.id,
  b.slug,
  b.name,
  coalesce(a.lead_status, 'active') as lead_status,
  a.owner_name,
  a.owner_phone,
  coalesce(a.owner_emails, '{}') as owner_emails,
  a.notes,
  (select d.hostname from public.domains d
    where d.business_id = b.id and d.kind = 'custom' and d.verified_at is not null and d.removed_at is null
    order by d.is_primary desc, d.created_at limit 1) as custom_domain,
  a.subscription_status,
  a.subscription_tier,
  a.monthly_price_cents,
  coalesce(a.stripe_setup_fee_paid, false) as stripe_setup_fee_paid,
  b.created_at,
  b.status,
  b.plan,
  b.vertical,
  b.entitlements,
  (select count(*) from public.business_members m where m.business_id = b.id and m.status = 'active') as member_count,
  (select count(*) from public.staff s where s.business_id = b.id and s.is_active) as staff_count,
  (select count(*) from public.bookings bk where bk.business_id = b.id) as booking_count,
  bb.billing_state,
  bb.billing_lapse_at,
  bb.locked_at,
  bb.lockout_days,
  bb.lock_takes_site_down,
  bb.deposit_fee_bps,
  o.plan as offer_plan,
  o.monthly_cents as offer_monthly_cents,
  o.setup_cents as offer_setup_cents
from public.businesses b
left join inscrivo.client_accounts a on a.business_id = b.id
left join public.business_billing bb on bb.business_id = b.id
left join public.billing_offers o on o.business_id = b.id;


-- ---------------------------------------------------------------------------------------------
-- What Stripe has given back of the platform's fee on a card deposit (read from Stripe's fee
-- object after a refund, shown in Payments → History). application_fee_cents is what was taken.
-- ---------------------------------------------------------------------------------------------
alter table public.payments
  add column application_fee_refunded_cents integer not null default 0
  check (application_fee_refunded_cents >= 0 and application_fee_refunded_cents <= application_fee_cents);
