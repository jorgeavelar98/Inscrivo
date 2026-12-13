-- Phase 1: tenancy. Businesses, their addresses (slug history, custom domains), members and invites,
-- plus the RLS helpers every tenant table uses.
--
-- Conventions for every tenant table (see CLAUDE.md, "Database"):
--   * uuid ids, a business_id column, created_at/updated_at with the set_updated_at trigger
--   * RLS on, with policies from private.apply_tenant_policies() so access rules stay uniform
--   * writes that need validation beyond "is this user an editor" go through server code with the
--     service role (bookings, payments, customers)

create extension if not exists btree_gist with schema extensions;
create extension if not exists citext with schema extensions;

-- Helpers live in `private`, which PostgREST does not expose. Policies may still call them.
create schema if not exists private;
grant usage on schema private to anon, authenticated, service_role;

-- ── Businesses ──────────────────────────────────────────────────────────────────────────────────

create table public.businesses (
  id uuid primary key default gen_random_uuid(),
  slug text not null unique
    check (slug ~ '^[a-z0-9](?:[a-z0-9-]{0,46}[a-z0-9])?$'),
  name text not null check (char_length(name) between 1 and 120),
  vertical text not null default 'services'
    check (vertical in ('food', 'beauty', 'services', 'other')),
  industry text,
  timezone text not null default 'America/Los_Angeles',
  locale text not null default 'en' check (locale in ('en', 'es')),
  -- { email, phone }
  contact jsonb not null default '{}'::jsonb,
  -- { line1, line2, city, state, postalCode, country, lat, lng }
  address jsonb not null default '{}'::jsonb,
  -- Theme: logo, colors, fonts, button style, hero. Shape: src/lib/branding/schema.ts
  brand jsonb not null default '{}'::jsonb,
  -- Mini-site content: story, highlights, gallery, reviews, seo, social, announcement, ...
  -- Shape: src/lib/site/schema.ts
  site jsonb not null default '{}'::jsonb,
  -- Slot interval, notice, horizon, caps, approval, cancellation window, policies, reminders,
  -- deposits and payment methods. Shape: src/lib/booking/settings.ts
  booking_settings jsonb not null default '{}'::jsonb,
  plan text not null default 'free',
  -- Per-business overrides on top of the plan's entitlements (src/lib/entitlements.ts)
  entitlements jsonb not null default '{}'::jsonb,
  status text not null default 'active' check (status in ('draft', 'active', 'suspended')),
  created_by uuid references auth.users (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create trigger businesses_updated_at before update on public.businesses
  for each row execute function public.set_updated_at();

-- Old slugs keep working: the tenant router 301s them to the current slug.
create table public.business_slug_history (
  old_slug text primary key,
  business_id uuid not null references public.businesses (id) on delete cascade,
  created_at timestamptz not null default now()
);
create index business_slug_history_business_idx on public.business_slug_history (business_id);

-- A slug is either live on one business or remembered for one business, never both.
create or replace function private.track_slug_change()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if exists (
    select 1 from public.business_slug_history h
    where h.old_slug = new.slug and h.business_id <> new.id
  ) then
    raise exception 'slug "%" is reserved by another business', new.slug using errcode = 'unique_violation';
  end if;

  -- Reclaiming one of your own old slugs
  delete from public.business_slug_history where old_slug = new.slug;

  if tg_op = 'UPDATE' and new.slug is distinct from old.slug then
    insert into public.business_slug_history (old_slug, business_id)
    values (old.slug, old.id)
    on conflict (old_slug) do nothing;
  end if;
  return new;
end;
$$;

create trigger businesses_track_slug
  before insert or update of slug on public.businesses
  for each row execute function private.track_slug_change();

-- Custom domains (subdomains resolve from businesses.slug, so they need no row here).
create table public.domains (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses (id) on delete cascade,
  hostname text not null unique check (hostname = lower(hostname) and hostname ~ '^[a-z0-9.-]+$'),
  kind text not null default 'custom' check (kind in ('subdomain', 'custom')),
  verified_at timestamptz,
  is_primary boolean not null default false,
  -- Last answer from the Vercel domains API: verification records, misconfiguration, ...
  verification jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index domains_business_idx on public.domains (business_id);
create unique index domains_one_primary on public.domains (business_id) where is_primary;
create trigger domains_updated_at before update on public.domains
  for each row execute function public.set_updated_at();

-- ── Members & invites ───────────────────────────────────────────────────────────────────────────

create table public.business_members (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses (id) on delete cascade,
  user_id uuid not null references auth.users (id) on delete cascade,
  role text not null check (role in ('owner', 'admin', 'member', 'support')),
  status text not null default 'active' check (status in ('active', 'removed')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (business_id, user_id)
);
create index business_members_user_idx on public.business_members (user_id) where status = 'active';
create trigger business_members_updated_at before update on public.business_members
  for each row execute function public.set_updated_at();

create table public.member_invites (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses (id) on delete cascade,
  email extensions.citext not null,
  role text not null check (role in ('admin', 'member', 'support')),
  -- SHA-256 of the token in the invite link; the token itself is never stored
  token_hash text not null unique,
  invited_by uuid references auth.users (id) on delete set null,
  expires_at timestamptz not null default now() + interval '7 days',
  accepted_at timestamptz,
  accepted_by uuid references auth.users (id) on delete set null,
  revoked_at timestamptz,
  created_at timestamptz not null default now()
);
create index member_invites_business_idx on public.member_invites (business_id);

-- ── RLS helpers ─────────────────────────────────────────────────────────────────────────────────

-- security definer so policies on business_members itself don't recurse
create or replace function private.business_role(p_business_id uuid)
returns text
language sql
stable
security definer
set search_path = ''
as $$
  select m.role from public.business_members m
  where m.business_id = p_business_id and m.user_id = (select auth.uid()) and m.status = 'active'
$$;

create or replace function private.is_business_member(p_business_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.business_members m
    where m.business_id = p_business_id and m.user_id = (select auth.uid()) and m.status = 'active'
  )
$$;

-- Owners, admins and members edit configuration; support staff only work bookings.
create or replace function private.is_business_editor(p_business_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(private.business_role(p_business_id) in ('owner', 'admin', 'member'), false)
$$;

create or replace function private.is_business_admin(p_business_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(private.business_role(p_business_id) in ('owner', 'admin'), false)
$$;

grant execute on all functions in schema private to anon, authenticated, service_role;

/**
 * Gives a tenant table the standard policies:
 *   read  : 'public' (anyone, e.g. the catalog), 'members' (any active member)
 *   write : editors (owner/admin/member) when p_editor_writes, otherwise service role only
 * A table with extra rules (e.g. only active rows public) adds its own policies afterwards.
 */
create or replace procedure private.apply_tenant_policies(
  p_table regclass,
  p_read text,
  p_editor_writes boolean default true
)
language plpgsql
as $$
declare
  t text := p_table::text;
  short text := split_part(p_table::text, '.', 2);
begin
  execute format('alter table %s enable row level security', t);

  if p_read = 'public' then
    execute format('create policy %I on %s for select to anon, authenticated using (true)', short || '_read_public', t);
  elsif p_read = 'members' then
    execute format(
      'create policy %I on %s for select to authenticated using (private.is_business_member(business_id))',
      short || '_read_members', t);
  elsif p_read is not null then
    raise exception 'unknown read mode %', p_read;
  end if;

  if p_editor_writes then
    execute format(
      'create policy %I on %s for insert to authenticated with check (private.is_business_editor(business_id))',
      short || '_insert_editors', t);
    execute format(
      'create policy %I on %s for update to authenticated using (private.is_business_editor(business_id)) with check (private.is_business_editor(business_id))',
      short || '_update_editors', t);
    execute format(
      'create policy %I on %s for delete to authenticated using (private.is_business_editor(business_id))',
      short || '_delete_editors', t);
  end if;
end;
$$;

-- ── Policies ────────────────────────────────────────────────────────────────────────────────────

alter table public.businesses enable row level security;
create policy businesses_read_active on public.businesses
  for select to anon, authenticated using (status = 'active' or private.is_business_member(id));
create policy businesses_update_editors on public.businesses
  for update to authenticated using (private.is_business_editor(id)) with check (private.is_business_editor(id));
-- Creating a business also creates its owner membership, so it goes through server code.

alter table public.business_slug_history enable row level security;
create policy business_slug_history_read on public.business_slug_history
  for select to anon, authenticated using (true);

call private.apply_tenant_policies('public.domains', 'public', false);

alter table public.business_members enable row level security;
create policy business_members_read on public.business_members
  for select to authenticated using (user_id = (select auth.uid()) or private.is_business_member(business_id));
-- Membership changes (invites, role changes, removal) go through server code.

call private.apply_tenant_policies('public.member_invites', 'members', false);

-- Column-level hardening: only server code may change plan, entitlements, status or slug
revoke update on public.businesses from authenticated;
grant update (name, vertical, industry, timezone, locale, contact, address, brand, site, booking_settings)
  on public.businesses to authenticated;
