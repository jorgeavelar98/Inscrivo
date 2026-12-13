-- Phase 2: what the catalog editor needs on top of 20261212000200_catalog.sql.
--
--   * is_visible  : listed on the public services/menu pages. A hidden item is still active, so it
--                   can be booked through a direct link (private or VIP services).
--   * archived_at : soft delete. Archived items leave the editor and the site but keep their row,
--                   so bookings and reports that point at them stay intact. Restorable.
--   * reorder RPCs: one round trip to save a new order, run as the caller so RLS still decides.
--   * inscrivo.leads.business_id: the operator's lead list links to platform businesses (the old
--                   client_id pointed at legacy_inscrivo.clients). Filled by scripts/migrate-legacy.ts.

alter table public.catalog_items
  add column is_visible boolean not null default true,
  add column archived_at timestamptz;

create index catalog_items_archived_idx on public.catalog_items (business_id) where archived_at is not null;

-- The public sees active, unarchived items; members see everything of their business
drop policy catalog_items_read on public.catalog_items;
create policy catalog_items_read on public.catalog_items
  for select to anon, authenticated
  using ((is_active and archived_at is null) or private.is_business_member(business_id));

/**
 * Sets sort = position in p_ids (0-based) for the given categories of one business. Ids that
 * aren't in the business are ignored. Security invoker: RLS (editors only) applies to the update.
 * Returns how many rows changed.
 */
create or replace function public.reorder_catalog_categories(p_business_id uuid, p_ids uuid[])
returns integer
language sql
security invoker
set search_path = ''
as $$
  with updated as (
    update public.catalog_categories c
    set sort = (o.ord - 1)::integer
    from unnest(p_ids) with ordinality as o(id, ord)
    where c.id = o.id and c.business_id = p_business_id and c.sort is distinct from (o.ord - 1)::integer
    returning 1
  )
  select count(*)::integer from updated
$$;

/** Same as reorder_catalog_categories, for items (normally the items of one category). */
create or replace function public.reorder_catalog_items(p_business_id uuid, p_ids uuid[])
returns integer
language sql
security invoker
set search_path = ''
as $$
  with updated as (
    update public.catalog_items i
    set sort = (o.ord - 1)::integer
    from unnest(p_ids) with ordinality as o(id, ord)
    where i.id = o.id and i.business_id = p_business_id and i.sort is distinct from (o.ord - 1)::integer
    returning 1
  )
  select count(*)::integer from updated
$$;

revoke all on function public.reorder_catalog_categories(uuid, uuid[]) from public, anon;
revoke all on function public.reorder_catalog_items(uuid, uuid[]) from public, anon;
grant execute on function public.reorder_catalog_categories(uuid, uuid[]) to authenticated, service_role;
grant execute on function public.reorder_catalog_items(uuid, uuid[]) to authenticated, service_role;

alter table inscrivo.leads
  add column if not exists business_id uuid references public.businesses (id) on delete set null;
create index if not exists leads_business_id_idx on inscrivo.leads (business_id) where business_id is not null;
