-- Baseline: the operator schema as it already exists in the hosted Business project.
--
-- Remotely this migration is a no-op: it is recorded as applied with `supabase migration repair`
-- (see docs/runbooks/phase-0-cutover.md). Locally it creates the same objects so `supabase db reset`
-- gives a database shaped like production. Every statement is idempotent for that reason.
--
-- The hosted leads/stripe_events tables also carry a client_id foreign key to the legacy
-- inscrivo.clients table; it is omitted here because that table only exists in legacy_inscrivo.

create extension if not exists pgcrypto with schema extensions;
create extension if not exists pg_cron;

create schema if not exists inscrivo;
grant usage on schema inscrivo to service_role;

create or replace function public.set_updated_at()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

create or replace function inscrivo.set_updated_at()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

create table if not exists inscrivo.leads (
  place_id text primary key,
  category text not null,
  name text not null,
  address text not null,
  city text not null,
  state text not null,
  phone text,
  website_uri text,
  website_type text not null check (website_type in ('instagram', 'facebook', 'listing', 'no-website', 'broken')),
  rating numeric(2, 1),
  review_count integer,
  search_query text not null,
  first_seen_at timestamptz not null default now(),
  last_seen_at timestamptz not null default now(),
  status text not null default 'new'
    check (status in ('new', 'contacted', 'interested', 'not_interested', 'do_not_contact', 'converted')),
  assigned_to text,
  notes text,
  next_follow_up date,
  client_id uuid,
  updated_at timestamptz not null default now()
);
alter table inscrivo.leads enable row level security;
create index if not exists leads_status_idx on inscrivo.leads (status);
create index if not exists leads_location_idx on inscrivo.leads (state, city);
create index if not exists leads_category_idx on inscrivo.leads (category);
create index if not exists leads_follow_up_idx on inscrivo.leads (next_follow_up) where next_follow_up is not null;

drop trigger if exists leads_updated_at on inscrivo.leads;
create trigger leads_updated_at before update on inscrivo.leads
  for each row execute function inscrivo.set_updated_at();

create table if not exists inscrivo.stripe_events (
  id text primary key,
  type text not null,
  client_id uuid,
  received_at timestamptz not null default now(),
  processed_at timestamptz
);
alter table inscrivo.stripe_events enable row level security;
create index if not exists stripe_events_received_at_idx on inscrivo.stripe_events (received_at);
create index if not exists stripe_events_client_id_idx on inscrivo.stripe_events (client_id);

create or replace function inscrivo.lead_facets()
returns jsonb
language sql
stable
set search_path = ''
as $$
  select jsonb_build_object(
    'categories', coalesce(
      (select jsonb_agg(category order by category)
       from (select distinct category from inscrivo.leads) c),
      '[]'::jsonb),
    'locations', coalesce(
      (select jsonb_agg(jsonb_build_object('city', city, 'state', state) order by state, city)
       from (select distinct city, state from inscrivo.leads) l),
      '[]'::jsonb),
    'assignees', coalesce(
      (select jsonb_agg(assigned_to order by assigned_to)
       from (select distinct assigned_to from inscrivo.leads where assigned_to is not null) a),
      '[]'::jsonb)
  );
$$;

create or replace function inscrivo.upsert_leads(rows jsonb)
returns integer
language plpgsql
set search_path = ''
as $$
declare
  written integer;
begin
  insert into inscrivo.leads as l (
    place_id, category, name, address, city, state, phone, website_uri, website_type,
    rating, review_count, search_query, first_seen_at, last_seen_at
  )
  select
    r.place_id, r.category, r.name, r.address, r.city, r.state, r.phone, r.website_uri, r.website_type,
    r.rating, r.review_count, r.search_query, r.last_seen_at, r.last_seen_at
  from jsonb_to_recordset(rows) as r(
    place_id text, category text, name text, address text, city text, state text, phone text,
    website_uri text, website_type text, rating numeric, review_count integer, search_query text,
    last_seen_at timestamptz
  )
  on conflict (place_id) do update set
    category     = excluded.category,
    name         = excluded.name,
    address      = excluded.address,
    city         = excluded.city,
    state        = excluded.state,
    phone        = excluded.phone,
    website_uri  = excluded.website_uri,
    website_type = excluded.website_type,
    rating       = excluded.rating,
    review_count = excluded.review_count,
    search_query = excluded.search_query,
    last_seen_at = excluded.last_seen_at
  where excluded.last_seen_at >= l.last_seen_at;
  get diagnostics written = row_count;

  -- Stale rows are skipped above, but they still prove the lead existed earlier.
  update inscrivo.leads as l
  set first_seen_at = r.last_seen_at
  from jsonb_to_recordset(rows) as r(place_id text, last_seen_at timestamptz)
  where l.place_id = r.place_id and r.last_seen_at < l.first_seen_at;

  return written;
end;
$$;

grant all on all tables in schema inscrivo to service_role;
grant execute on all functions in schema inscrivo to service_role;
