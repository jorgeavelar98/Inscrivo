-- Clients (/ops) only ever showed the operator's own CRM fields (pipeline status, notes,
-- subscription). Phase 7's businesses overview needs the platform's own facts too: what the
-- business actually is and how it's doing, not just what the operator wrote down about it.
-- New columns are appended, not interleaved: `create or replace view` refuses to reorder or
-- rename existing output columns (it rejects it as a rename), so every pre-existing column stays
-- in its original position.
create or replace view inscrivo.client_overview with (security_invoker = true) as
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
    where d.business_id = b.id and d.kind = 'custom' and d.verified_at is not null and d.removed_at is null
    order by d.is_primary desc, d.created_at limit 1) as custom_domain,
  a.subscription_status,
  a.subscription_tier,
  a.monthly_price_cents,
  coalesce(a.stripe_setup_fee_paid, false) as stripe_setup_fee_paid,
  b.created_at,
  b.status,
  b.plan,
  b.vertical,
  b.entitlements,
  (select count(*) from public.business_members m where m.business_id = b.id and m.status = 'active') as member_count,
  (select count(*) from public.staff s where s.business_id = b.id and s.is_active) as staff_count,
  (select count(*) from public.bookings bk where bk.business_id = b.id) as booking_count
from public.businesses b
left join inscrivo.client_accounts a on a.business_id = b.id;
