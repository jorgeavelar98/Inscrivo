-- Phase 8 review fixes: billing follow-up becomes durable work on a row, like reminders.
--
-- Before this, public.sync_billing_locks and public.record_subscription committed a state change
-- and handed the app a *delta* (which businesses locked, what the status was before). The app
-- consumed it once, outside any transaction, to do unbounded per-business follow-up: refresh
-- caches, write the activity log, queue emails, close card sessions. A run cut short by the
-- function limit, a transient error, or a Stripe event that failed and was retried lost the delta
-- for good, and the follow-up never happened for the businesses it hadn't reached.
--
-- So the delta stops being how follow-up is decided. Instead, exactly as public.booking_reminders
-- does for reminders:
--   * business_billing remembers *that* a business has something to announce (announce_due_at),
--     marked by triggers on the tables themselves, so no write path can forget;
--   * the tick claims due rows with a lease, announces them, and writes back when to look next;
--   * what to announce is derived from the business's current state (src/lib/billing/announce.ts),
--     keyed in the outbox, so a repeat queues only what is missing and nothing depends on having
--     seen the change happen.
-- last_locked_at is what makes "unlocked" a fact about the row rather than a delta: the lock an
-- unlock email is about is still on the row after the lock is lifted.
--
-- Transitions themselves (subscribed, locked, unlocked, a second subscription) are now written to
-- business_activity here, in the same statement that makes them. A transition is only knowable
-- where it happens, and in SQL it can neither be lost by a cut-short follow-up nor doubled by a
-- retry.

alter table public.business_billing
  -- When to announce this business again; null = nothing to say
  add column announce_due_at timestamptz,
  -- Bumped by every mark: the tick's answer is written only for the row as it read it
  add column announce_revision bigint not null default 1,
  -- Attempts since the last mark, for backoff and for giving up
  add column announce_attempts integer not null default 0,
  -- The lock most recently lifted, so an unlock email has its occurrence
  add column last_locked_at timestamptz;

create index business_billing_announce_idx on public.business_billing (announce_due_at) where announce_due_at is not null;
-- Both passes of sync_billing_locks filter on this; keeps them cheap as businesses are added
create index business_billing_lapse_idx on public.business_billing (billing_lapse_at) where billing_lapse_at is not null;

-- Which invoice a payment-failed email is about, so it can be derived from the row later instead
-- of from the Stripe object the event happened to carry
alter table public.billing_subscriptions add column latest_invoice_id text;
-- The offer version the subscription was bought at (checkout metadata), so an offer that moved
-- between the session and the payment is visible to the operator
alter table public.billing_subscriptions add column offer_version integer;

-- A BEFORE trigger on the row's own table: atomic with the change that needs announcing, and it
-- cannot recurse, so sync_billing_locks enqueues the follow-up in the statement that sets the lock.
create function private.mark_business_billing()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  new.announce_due_at := now();
  new.announce_revision := old.announce_revision + 1;
  -- Something new to say: a row that had given up starts over
  new.announce_attempts := 0;
  if old.locked_at is not null and new.locked_at is null then
    new.last_locked_at := old.locked_at;
  end if;
  return new;
end;
$$;

create trigger business_billing_announce before update of billing_state, billing_lapse_at, locked_at on public.business_billing
  for each row when (
    old.billing_state is distinct from new.billing_state
    or old.billing_lapse_at is distinct from new.billing_lapse_at
    or old.locked_at is distinct from new.locked_at
  )
  execute function private.mark_business_billing();

-- A subscription's status, its scheduled end, or the invoice a failure is about: the business has
-- something to say even when business_billing itself didn't move (a second subscription, a
-- renewal failing on a business already lapsing).
create function private.mark_billing_subscription()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  update public.business_billing bb
  set announce_due_at = now(), announce_revision = bb.announce_revision + 1, announce_attempts = 0
  where bb.business_id = new.business_id;
  return null;
end;
$$;

create trigger billing_subscriptions_announce after insert on public.billing_subscriptions
  for each row execute function private.mark_billing_subscription();

create trigger billing_subscriptions_announce_changed after update of status, cancel_at, ended_at, latest_invoice_id on public.billing_subscriptions
  for each row when (
    old.status is distinct from new.status
    or old.cancel_at is distinct from new.cancel_at
    or old.ended_at is distinct from new.ended_at
    or old.latest_invoice_id is distinct from new.latest_invoice_id
  )
  execute function private.mark_billing_subscription();

-- Claims due rows by pushing them back a lease, so two ticks never announce the same business and
-- one that fails waits behind the others; the tick then writes the real next time.
create function public.claim_due_announcements(
  p_now timestamptz default now(),
  p_limit integer default 50,
  p_lease interval default interval '10 minutes'
)
returns table (business_id uuid, revision bigint, attempts integer)
language sql
security definer
set search_path = ''
as $$
  update public.business_billing bb
  set announce_due_at = p_now + p_lease, announce_attempts = bb.announce_attempts + 1
  where bb.business_id in (
    select x.business_id
    from public.business_billing x
    where x.announce_due_at is not null and x.announce_due_at <= p_now
    order by x.announce_due_at
    limit p_limit
    for update skip locked
  )
  returning bb.business_id, bb.announce_revision, bb.announce_attempts;
$$;

-- When to announce next, per business ([{ business_id, revision, due_at, attempts }]), only where
-- nothing marked it since it was claimed: a business that changed meanwhile stays due now.
create function public.schedule_announcements(p jsonb)
returns integer
language sql
security definer
set search_path = ''
as $$
  with s as (
    select (e ->> 'business_id')::uuid as business_id,
           (e ->> 'revision')::bigint as revision,
           (e ->> 'due_at')::timestamptz as due_at,
           (e ->> 'attempts')::integer as attempts
    from jsonb_array_elements(p) e
  ), done as (
    update public.business_billing bb
    set announce_due_at = s.due_at, announce_attempts = coalesce(s.attempts, bb.announce_attempts)
    from s
    where bb.business_id = s.business_id and bb.announce_revision = s.revision
    returning 1
  )
  select count(*)::integer from done;
$$;

revoke all on function public.claim_due_announcements(timestamptz, integer, interval) from public, anon, authenticated;
grant execute on function public.claim_due_announcements(timestamptz, integer, interval) to service_role;
revoke all on function public.schedule_announcements(jsonb) from public, anon, authenticated;
grant execute on function public.schedule_announcements(jsonb) to service_role;

-- A transition, written where it happens
create function private.log_billing_activity(p_business uuid, p_action text, p_details jsonb default '{}'::jsonb)
returns void
language sql
security definer
set search_path = ''
as $$
  insert into public.business_activity (business_id, actor_id, actor_email, via, action, details)
  values (p_business, null, null, 'system', p_action, p_details);
$$;

-- As before, but the state it moves through is logged, and the lock it lifts is remembered by the
-- trigger above.
create or replace function private.apply_billing(p_business uuid, p_livemode boolean)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_mode boolean;
  s public.billing_subscriptions;
  effect text;
  v_before public.business_billing;
  v_after public.business_billing;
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

  select * into v_before from public.business_billing where business_id = p_business;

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

  select * into v_after from public.business_billing where business_id = p_business;
  if v_before.billing_state is distinct from 'subscribed' and v_after.billing_state = 'subscribed' then
    perform private.log_billing_activity(p_business, 'billing.subscribed',
      jsonb_build_object('subscription', s.stripe_subscription_id, 'status', s.status));
  end if;
  if v_before.locked_at is null and v_after.locked_at is not null then
    perform private.log_billing_activity(p_business, 'billing.locked',
      jsonb_build_object('subscription', s.stripe_subscription_id, 'status', s.status));
  end if;
  if v_before.locked_at is not null and v_after.locked_at is null then
    perform private.log_billing_activity(p_business, 'billing.unlocked',
      jsonb_build_object('subscription', s.stripe_subscription_id, 'status', s.status));
  end if;
end;
$$;

-- As before, plus: one business at a time when asked (an operator changing one business's lockout
-- days scans one indexed row, not every business), and each change is logged where it is made.
drop function public.sync_billing_locks(timestamptz);

create function public.sync_billing_locks(p_now timestamptz default now(), p_business uuid default null)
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
    where (p_business is null or bb.business_id = p_business)
      and bb.locked_at is null
      and bb.billing_state = 'subscribed'
      and bb.billing_lapse_at is not null
      and bb.billing_lapse_at + coalesce(bb.lockout_days, ps.lockout_days) * interval '1 day' <= p_now
    returning bb.business_id as id
  ), logged as (
    insert into public.business_activity (business_id, actor_id, actor_email, via, action, details)
    select c.id, null, null, 'system', 'billing.locked', jsonb_build_object('reason', 'lapse') from changed c
    returning public.business_activity.business_id as id
  )
  select l.id, true from logged l;

  return query
  with changed as (
    update public.business_billing bb
    set locked_at = null
    from public.platform_settings ps
    where (p_business is null or bb.business_id = p_business)
      and bb.locked_at is not null
      and not (
        bb.billing_state = 'subscribed'
        and bb.billing_lapse_at is not null
        and bb.billing_lapse_at + coalesce(bb.lockout_days, ps.lockout_days) * interval '1 day' <= p_now
      )
    returning bb.business_id as id
  ), logged as (
    insert into public.business_activity (business_id, actor_id, actor_email, via, action, details)
    select c.id, null, null, 'system', 'billing.unlocked', jsonb_build_object('reason', 'lapse') from changed c
    returning public.business_activity.business_id as id
  )
  select l.id, false from logged l;
end;
$$;

revoke all on function public.sync_billing_locks(timestamptz, uuid) from public, anon, authenticated;
grant execute on function public.sync_billing_locks(timestamptz, uuid) to service_role;

-- record_subscription no longer reports a delta for the app to act on: the triggers above mark the
-- business, and what to say is derived from its state. It keeps only what the caller needs to know
-- about the write itself, and logs a second subscription where it finds one.
create or replace function public.record_subscription(p jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_business uuid := (p ->> 'business_id')::uuid;
  v_livemode boolean := (p ->> 'livemode')::boolean;
  v_id uuid;
  v_current text;
  v_extras jsonb;
  v_had_extras boolean;
begin
  -- One writer per business at a time
  perform 1 from public.business_billing where business_id = v_business for update;
  if not found then
    return jsonb_build_object('outcome', 'unknown_business');
  end if;

  insert into public.billing_subscriptions as s (
    business_id, livemode, stripe_customer_id, stripe_subscription_id, stripe_price_id, plan, monthly_cents, currency,
    status, stripe_created_at, current_period_end, cancel_at, ended_at, lapse_since, offer_id, offer_version,
    latest_invoice_id, stripe_synced_at
  ) values (
    v_business, v_livemode, p ->> 'customer_id', p ->> 'subscription_id', p ->> 'price_id', p ->> 'plan',
    (p ->> 'monthly_cents')::integer, coalesce(p ->> 'currency', 'usd'),
    p ->> 'status', (p ->> 'created_at')::timestamptz, (p ->> 'current_period_end')::timestamptz,
    (p ->> 'cancel_at')::timestamptz, (p ->> 'ended_at')::timestamptz, (p ->> 'lapse_since')::timestamptz,
    nullif(p ->> 'offer_id', '')::uuid, (p ->> 'offer_version')::integer,
    p ->> 'latest_invoice_id', (p ->> 'synced_at')::timestamptz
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
        offer_version = coalesce(excluded.offer_version, s.offer_version),
        latest_invoice_id = coalesce(excluded.latest_invoice_id, s.latest_invoice_id),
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

  v_current := (private.current_subscription(v_business, v_livemode)).stripe_subscription_id;
  select coalesce(jsonb_agg(x.stripe_subscription_id order by x.stripe_subscription_id), '[]'::jsonb) into v_extras
  from public.billing_subscriptions x
  where x.business_id = v_business and x.livemode = v_livemode
    and x.stripe_subscription_id <> v_current
    and private.subscription_rank(x.status) in (0, 1);

  if v_extras <> '[]'::jsonb then
    -- Logged once per set: the same extras seen again say nothing new
    select exists (
      select 1 from public.business_activity a
      where a.business_id = v_business and a.action = 'billing.duplicate_subscription'
        and a.details -> 'duplicates' = v_extras and a.details ->> 'current' = v_current
    ) into v_had_extras;
    if not v_had_extras then
      perform private.log_billing_activity(v_business, 'billing.duplicate_subscription',
        jsonb_build_object('current', v_current, 'duplicates', v_extras));
    end if;
  end if;

  return jsonb_build_object('outcome', 'applied', 'current', v_current, 'extras', v_extras);
end;
$$;

revoke all on function public.record_subscription(jsonb) from public, anon, authenticated;
grant execute on function public.record_subscription(jsonb) to service_role;

-- Every business with something already true to say is announced by the first tick (a lock in
-- place, a lapse running, a subscription on file), so nothing from before this migration is lost.
update public.business_billing bb
set announce_due_at = now()
where bb.locked_at is not null
   or bb.billing_lapse_at is not null
   or exists (select 1 from public.billing_subscriptions s where s.business_id = bb.business_id);
