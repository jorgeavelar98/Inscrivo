-- Phase 8 review fixes, round 3. 20261217110000_billing_announce.sql is applied as it is; this
-- file changes two of its functions and adds one.
--
-- 1. record_subscription stores the offer a subscription was bought on only while that offer
--    still exists. billing_subscriptions.offer_id references billing_offers, and an operator may
--    remove the offer while the owner is on Stripe's page: the payment went through, so it must be
--    recorded (every retry of its events used to fail on the foreign key).
-- 2. apply_billing also says what a business is with no subscription in the billing mode: one the
--    other mode's subscriptions made `subscribed` goes back to `offered` (it has an offer) or
--    `demo`, with no countdown and no lock.
-- 3. rederive_billing() runs apply_billing for every business that billing could have touched, in
--    the current mode. The operator's mode switch calls it (src/app/api/operator/platform), so a
--    countdown started by test-mode subscriptions can't lock a business once billing is live.
--    The triggers on business_billing mark each change for the announce step, as for any change.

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
  effect := case
    when s.id is null then 'absent'
    else case private.subscription_rank(s.status) when 0 then 'live' when 1 then 'lapsing' when 3 then 'ended' else 'none' end
  end;

  select * into v_before from public.business_billing where business_id = p_business;

  -- No subscription in this mode (the operator switched the billing mode): what the other mode's
  -- subscriptions made true no longer is. A subscribed business goes back to its offer, or to demo,
  -- and owes nothing.
  if effect = 'absent' then
    update public.business_billing bb
    set billing_state = case when exists (select 1 from public.billing_offers o where o.business_id = p_business) then 'offered' else 'demo' end,
        billing_lapse_at = null,
        locked_at = null
    where bb.business_id = p_business and bb.billing_state = 'subscribed';
  end if;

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
  if v_before.billing_state = 'subscribed' and v_after.billing_state is distinct from 'subscribed' then
    perform private.log_billing_activity(p_business, 'billing.unsubscribed',
      jsonb_build_object('reason', 'no_subscription_in_mode', 'livemode', p_livemode, 'state', v_after.billing_state));
  end if;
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
    -- The offer it was bought on, while that offer is still there: an operator may remove it while
    -- the owner is paying, and the payment must still be recorded (offer_version keeps what it was)
    (select o.id from public.billing_offers o where o.id = nullif(p ->> 'offer_id', '')::uuid and o.business_id = v_business),
    (p ->> 'offer_version')::integer,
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

create or replace function public.rederive_billing()
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_mode boolean;
  v_business uuid;
  v_count integer := 0;
begin
  select billing_livemode into v_mode from public.platform_settings;
  for v_business in
    select bb.business_id from public.business_billing bb
    where bb.billing_state = 'subscribed'
       or exists (select 1 from public.billing_subscriptions s where s.business_id = bb.business_id)
    order by bb.business_id
  loop
    -- One writer per business at a time, as record_subscription
    perform 1 from public.business_billing where business_id = v_business for update;
    perform private.apply_billing(v_business, v_mode);
    v_count := v_count + 1;
  end loop;
  return v_count;
end;
$$;

revoke all on function public.rederive_billing() from public, anon, authenticated;
grant execute on function public.rederive_billing() to service_role;
