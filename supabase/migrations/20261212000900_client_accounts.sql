-- The operator Clients page (/ops) used to read inscrivo.clients + client_overview, which moved
-- to legacy_inscrivo. Its data now lives in inscrivo.client_accounts, one row per business: the
-- operator-only side of a customer (pipeline status, owner contact, notes, subscription). The
-- client_overview view joins it to public.businesses, so every business shows up on the page
-- whether or not it has an account row yet.
--
-- Operator-only: RLS is on with no policies, so only the service role reads or writes it.

create table inscrivo.client_accounts (
  business_id uuid primary key references public.businesses (id) on delete cascade,
  lead_status text not null default 'active'
    check (lead_status in ('prospect', 'demo_sent', 'active', 'churned')),
  owner_name text,
  owner_phone text,
  owner_emails text[] not null default '{}',
  notes text,
  subscription_status text,
  subscription_tier text,
  monthly_price_cents integer check (monthly_price_cents is null or monthly_price_cents >= 0),
  stripe_setup_fee_paid boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
alter table inscrivo.client_accounts enable row level security;
create trigger client_accounts_updated_at before update on inscrivo.client_accounts
  for each row execute function public.set_updated_at();

-- Carry over what the old Clients page held. Matched by slug; absent on a fresh local database.
do $$
begin
  if to_regclass('legacy_inscrivo.clients') is not null then
    insert into inscrivo.client_accounts (
      business_id, lead_status, owner_name, owner_phone, owner_emails, notes,
      subscription_status, subscription_tier, monthly_price_cents, stripe_setup_fee_paid, created_at
    )
    select b.id, c.lead_status, c.owner_name, c.owner_phone, coalesce(c.owner_emails, '{}'), c.notes,
           bl.subscription_status, bl.subscription_tier, bl.monthly_price_cents,
           coalesce(bl.stripe_setup_fee_paid, false), c.created_at
    from legacy_inscrivo.clients c
    join public.businesses b on b.slug = c.slug
    left join legacy_inscrivo.client_billing bl on bl.client_id = c.id
    on conflict (business_id) do nothing;
  end if;
end;
$$;

create view inscrivo.client_overview with (security_invoker = true) as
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
    where d.business_id = b.id and d.kind = 'custom' and d.verified_at is not null
    order by d.is_primary desc, d.created_at limit 1) as custom_domain,
  a.subscription_status,
  a.subscription_tier,
  a.monthly_price_cents,
  coalesce(a.stripe_setup_fee_paid, false) as stripe_setup_fee_paid,
  b.created_at
from public.businesses b
left join inscrivo.client_accounts a on a.business_id = b.id;

grant select, insert, update on inscrivo.client_accounts to service_role;
grant select on inscrivo.client_overview to service_role;
