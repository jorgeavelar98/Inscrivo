-- Rows can only point at rows of their own business.
--
-- Tenant write policies check business_id on the row being written, but a plain foreign key only
-- checks that the target exists. An editor of business A could otherwise attach A's staff to B's
-- service (staff_services), or A's rows to B's staff or category. Each reference below becomes a
-- composite key on (id, business_id), so the database rejects cross-business links for everyone.
--
-- Also: deleting a category no longer deletes its option templates; they become business-wide,
-- like items do.

-- Targets: (id, business_id) must be unique to be referenced
alter table public.catalog_categories add constraint catalog_categories_id_business_key unique (id, business_id);
alter table public.catalog_items add constraint catalog_items_id_business_key unique (id, business_id);
alter table public.staff add constraint staff_id_business_key unique (id, business_id);
alter table public.business_members add constraint business_members_id_business_key unique (id, business_id);

-- Catalog
alter table public.catalog_items
  drop constraint catalog_items_category_id_fkey,
  add constraint catalog_items_category_id_fkey foreign key (category_id, business_id)
    references public.catalog_categories (id, business_id) on delete set null (category_id);

alter table public.option_group_templates
  drop constraint option_group_templates_category_id_fkey,
  add constraint option_group_templates_category_id_fkey foreign key (category_id, business_id)
    references public.catalog_categories (id, business_id) on delete set null (category_id);

-- Scheduling
alter table public.staff
  drop constraint staff_member_id_fkey,
  add constraint staff_member_id_fkey foreign key (member_id, business_id)
    references public.business_members (id, business_id) on delete set null (member_id);

alter table public.staff_services
  drop constraint staff_services_staff_id_fkey,
  drop constraint staff_services_item_id_fkey,
  add constraint staff_services_staff_id_fkey foreign key (staff_id, business_id)
    references public.staff (id, business_id) on delete cascade,
  add constraint staff_services_item_id_fkey foreign key (item_id, business_id)
    references public.catalog_items (id, business_id) on delete cascade;

alter table public.schedules
  drop constraint schedules_staff_id_fkey,
  add constraint schedules_staff_id_fkey foreign key (staff_id, business_id)
    references public.staff (id, business_id) on delete cascade;

alter table public.time_off
  drop constraint time_off_staff_id_fkey,
  add constraint time_off_staff_id_fkey foreign key (staff_id, business_id)
    references public.staff (id, business_id) on delete cascade;
