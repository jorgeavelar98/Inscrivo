-- Editors may see (and so list and delete) their own business's media. Storage removes an object
-- only when the caller can also select it, so without this a member's session could upload but
-- never clean up replaced images. The bucket is public for reading by URL either way.
create policy business_media_select on storage.objects
  for select to authenticated
  using (bucket_id = 'business-media' and private.is_business_editor(private.storage_business_id(name)));
