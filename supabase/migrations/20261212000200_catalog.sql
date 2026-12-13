-- Phase 2: the catalog. One table of items serves services (appointments), menu items (preorders),
-- quote requests and display-only listings; `booking_mode` decides which flow an item uses.
-- JSON column shapes are defined (and validated) in src/lib/catalog/schema.ts.

create table public.catalog_categories (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses (id) on delete cascade,
  name text not null check (char_length(name) between 1 and 100),
  description text,
  sort integer not null default 0,
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index catalog_categories_business_idx on public.catalog_categories (business_id, sort);
create trigger catalog_categories_updated_at before update on public.catalog_categories
  for each row execute function public.set_updated_at();

create table public.catalog_items (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses (id) on delete cascade,
  category_id uuid references public.catalog_categories (id) on delete set null,
  slug text not null check (slug ~ '^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?$'),
  kind text not null default 'service' check (kind in ('service', 'product')),
  booking_mode text not null default 'appointment'
    check (booking_mode in ('appointment', 'preorder', 'quote_request', 'display_only')),
  name text not null check (char_length(name) between 1 and 200),
  description text,
  -- [{ path, alt }] in the business-media bucket
  photos jsonb not null default '[]'::jsonb,
  price_cents integer check (price_cents is null or price_cents >= 0),
  price_type text not null default 'fixed' check (price_type in ('fixed', 'starting_at', 'free', 'quote')),
  duration_min integer check (duration_min is null or duration_min between 5 and 1440),
  buffer_after_min integer not null default 0 check (buffer_after_min between 0 and 480),
  -- 0 = Sunday .. 6 = Saturday; null means every day the business is open
  available_weekdays smallint[],
  -- Overrides booking_settings.minNoticeMin when larger
  lead_time_min integer check (lead_time_min is null or lead_time_min >= 0),
  -- null inherits booking_settings.approval
  approval_mode text check (approval_mode in ('auto', 'manual')),
  -- null inherits booking_settings.deposit; { type: 'none'|'fixed'|'percent'|'full', value }
  deposit jsonb,
  -- [{ id, name, required, minSelect, maxSelect, options: [{ id, label, priceDeltaCents, durationDeltaMin }] }]
  option_groups jsonb not null default '[]'::jsonb,
  -- [{ id, label, type, required, placeholder, maxLength, ... }]
  custom_fields jsonb not null default '[]'::jsonb,
  -- { increment, min, max }
  quantity_constraints jsonb not null default '{}'::jsonb,
  tags text[] not null default '{}',
  -- Long-form service page content (InscrivoSites ServiceDetails)
  details jsonb,
  featured boolean not null default false,
  sort integer not null default 0,
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (business_id, slug),
  check (booking_mode <> 'appointment' or duration_min is not null)
);
create index catalog_items_business_idx on public.catalog_items (business_id, category_id, sort);
create index catalog_items_category_idx on public.catalog_items (category_id);
create trigger catalog_items_updated_at before update on public.catalog_items
  for each row execute function public.set_updated_at();

-- Reusable option groups ("Frosting", "Nail length"), attachable to many items
create table public.option_group_templates (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses (id) on delete cascade,
  category_id uuid references public.catalog_categories (id) on delete cascade,
  -- Same shape as one entry of catalog_items.option_groups
  definition jsonb not null,
  sort integer not null default 0,
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index option_group_templates_business_idx on public.option_group_templates (business_id);
create index option_group_templates_category_idx on public.option_group_templates (category_id);
create trigger option_group_templates_updated_at before update on public.option_group_templates
  for each row execute function public.set_updated_at();

-- Anyone may read the active catalog; members also see inactive rows
alter table public.catalog_categories enable row level security;
create policy catalog_categories_read on public.catalog_categories
  for select to anon, authenticated using (is_active or private.is_business_member(business_id));
call private.apply_tenant_policies('public.catalog_categories', null);

alter table public.catalog_items enable row level security;
create policy catalog_items_read on public.catalog_items
  for select to anon, authenticated using (is_active or private.is_business_member(business_id));
call private.apply_tenant_policies('public.catalog_items', null);

call private.apply_tenant_policies('public.option_group_templates', 'members');
