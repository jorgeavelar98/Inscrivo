-- Media storage. One public bucket for every business's site and catalog images, keyed by
-- business: business-media/<business_id>/<area>/<file>. Customer uploads from booking intake forms
-- go to a private bucket through signed upload URLs that server code issues.

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values
  ('business-media', 'business-media', true, 10485760,
   array['image/jpeg', 'image/png', 'image/webp', 'image/gif', 'image/avif', 'image/svg+xml']),
  ('booking-uploads', 'booking-uploads', false, 10485760,
   array['image/jpeg', 'image/png', 'image/webp', 'image/heic', 'application/pdf'])
on conflict (id) do nothing;

-- The first path segment is the business id
create or replace function private.storage_business_id(p_name text)
returns uuid
language sql
immutable
as $$
  select case
    when split_part(p_name, '/', 1) ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
    then split_part(p_name, '/', 1)::uuid
  end
$$;
grant execute on function private.storage_business_id(text) to anon, authenticated, service_role;

create policy business_media_insert on storage.objects
  for insert to authenticated
  with check (bucket_id = 'business-media' and private.is_business_editor(private.storage_business_id(name)));
create policy business_media_update on storage.objects
  for update to authenticated
  using (bucket_id = 'business-media' and private.is_business_editor(private.storage_business_id(name)));
create policy business_media_delete on storage.objects
  for delete to authenticated
  using (bucket_id = 'business-media' and private.is_business_editor(private.storage_business_id(name)));

create policy booking_uploads_read_members on storage.objects
  for select to authenticated
  using (bucket_id = 'booking-uploads' and private.is_business_member(private.storage_business_id(name)));
