-- Phase 3: who works when. Staff (providers), which services each offers, weekly schedules,
-- time off and food pickup windows. Availability itself is computed in src/lib/availability/.
--
-- Every business has at least one staff row (onboarding creates one for the owner), so every
-- appointment has a staff_id and the exclusion constraint in bookings can guard it.

create table public.staff (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses (id) on delete cascade,
  -- Staff may have no login; linking a member lets them see their own calendar
  member_id uuid references public.business_members (id) on delete set null,
  name text not null check (char_length(name) between 1 and 100),
  photo text,
  bio text,
  color text not null default '#6366f1' check (color ~ '^#[0-9a-fA-F]{6}$'),
  sort integer not null default 0,
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index staff_business_idx on public.staff (business_id, sort);
create index staff_member_idx on public.staff (member_id);
create trigger staff_updated_at before update on public.staff
  for each row execute function public.set_updated_at();

create table public.staff_services (
  staff_id uuid not null references public.staff (id) on delete cascade,
  item_id uuid not null references public.catalog_items (id) on delete cascade,
  business_id uuid not null references public.businesses (id) on delete cascade,
  price_cents integer check (price_cents is null or price_cents >= 0),
  duration_min integer check (duration_min is null or duration_min between 5 and 1440),
  primary key (staff_id, item_id)
);
create index staff_services_item_idx on public.staff_services (item_id);
create index staff_services_business_idx on public.staff_services (business_id);

-- Weekly hours. staff_id null = the business's own opening hours. Several rows per weekday
-- express breaks (9-12 and 13-17).
create table public.schedules (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses (id) on delete cascade,
  staff_id uuid references public.staff (id) on delete cascade,
  weekday smallint not null check (weekday between 0 and 6),
  start_time time not null,
  end_time time not null,
  created_at timestamptz not null default now(),
  check (end_time > start_time)
);
create index schedules_business_idx on public.schedules (business_id, staff_id, weekday);
create index schedules_staff_idx on public.schedules (staff_id);

-- Blackouts. staff_id null closes the whole business (holidays, blocked pickup dates).
create table public.time_off (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses (id) on delete cascade,
  staff_id uuid references public.staff (id) on delete cascade,
  starts_at timestamptz not null,
  ends_at timestamptz not null,
  reason text,
  created_at timestamptz not null default now(),
  check (ends_at > starts_at)
);
create index time_off_business_idx on public.time_off (business_id, starts_at);
create index time_off_staff_idx on public.time_off (staff_id);

-- Recurring weekly pickup slots for preorders, each with an optional capacity (units)
create table public.pickup_windows (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses (id) on delete cascade,
  weekday smallint not null check (weekday between 0 and 6),
  start_time time not null,
  end_time time not null,
  capacity integer check (capacity is null or capacity > 0),
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (end_time > start_time)
);
create index pickup_windows_business_idx on public.pickup_windows (business_id, weekday);
create trigger pickup_windows_updated_at before update on public.pickup_windows
  for each row execute function public.set_updated_at();

alter table public.staff enable row level security;
create policy staff_read on public.staff
  for select to anon, authenticated using (is_active or private.is_business_member(business_id));
call private.apply_tenant_policies('public.staff', null);

call private.apply_tenant_policies('public.staff_services', 'public');
call private.apply_tenant_policies('public.schedules', 'public');
call private.apply_tenant_policies('public.pickup_windows', 'public');
-- Reasons can be personal, so time off is members-only; availability reads it server-side
call private.apply_tenant_policies('public.time_off', 'members');
