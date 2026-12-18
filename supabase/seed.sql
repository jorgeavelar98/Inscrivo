-- Local development data, loaded by `supabase db reset` (never by migrations or in production).
--
-- Owner login: owner@example.com. Request a sign-in code at http://app.localhost:3000/login and
-- read it in Mailpit at http://127.0.0.1:54324.
-- Tenant site: http://test-nails.localhost:3000

insert into auth.users (
  instance_id, id, aud, role, email, encrypted_password, email_confirmed_at,
  raw_app_meta_data, raw_user_meta_data, created_at, updated_at,
  confirmation_token, email_change, email_change_token_new, recovery_token
) values (
  '00000000-0000-0000-0000-000000000000', '11111111-1111-4111-8111-111111111111', 'authenticated', 'authenticated',
  'owner@example.com', extensions.crypt('password123', extensions.gen_salt('bf')), now(),
  '{"provider":"email","providers":["email"]}', '{"full_name":"Tina Nguyen"}', now(), now(), '', '', '', ''
);

insert into auth.identities (id, user_id, provider_id, identity_data, provider, last_sign_in_at, created_at, updated_at)
values (
  gen_random_uuid(), '11111111-1111-4111-8111-111111111111', '11111111-1111-4111-8111-111111111111',
  '{"sub":"11111111-1111-4111-8111-111111111111","email":"owner@example.com","email_verified":true}',
  'email', now(), now(), now()
);

insert into public.businesses (id, slug, name, vertical, timezone, contact, address, brand, site, booking_settings, created_by)
values (
  '22222222-2222-4222-8222-222222222222', 'test-nails', 'Test Nails', 'beauty', 'America/Los_Angeles',
  '{"email":"owner@example.com","phone":"(555) 010-2030"}',
  '{"line1":"123 Main St","line2":null,"city":"Santa Ana","state":"CA","postalCode":"92701","country":"US"}',
  '{"presetId":"warm-blush","mode":"light","palette":{"primary":"#e11d48","secondary":"#f43f5e","background":"#fff7f7","surface":"#fff1f2","text":"#1c1917","muted":"#78716c","border":"#fecdd3"},"fonts":{"heading":"Playfair Display","body":"Lato"},"buttonStyle":"rounded","logo":null,"heroImage":null,"showLogoInHero":true}',
  '{"tagline":"Nail art that lasts","description":"A cozy studio for gel manicures, pedicures and custom nail art.","story":"Tina opened Test Nails in 2019 after a decade at other salons.\n\nEvery set is done by hand, with care.","foundedYear":2019,"highlights":[{"title":"Clean & safe","text":"Hospital-grade sterilization for every tool."},{"title":"Custom art","text":"Bring a photo and we will make it happen."}],"reviews":[{"author":"Maria G.","rating":5,"text":"Best gel manicure I have ever had!","source":"Google","date":"2026-10-01","url":null}],"social":{"instagram":"https://instagram.com/testnails"}}',
  '{"policies":[{"key":"cancellation","title":"Cancellations","body":"Please cancel at least 24 hours in advance."}],"notifyOwnerEmail":"owner@example.com"}',
  '11111111-1111-4111-8111-111111111111'
);

insert into public.business_members (id, business_id, user_id, role)
values ('33333333-3333-4333-8333-333333333333', '22222222-2222-4222-8222-222222222222', '11111111-1111-4111-8111-111111111111', 'owner');

insert into public.staff (business_id, member_id, name, color)
values ('22222222-2222-4222-8222-222222222222', '33333333-3333-4333-8333-333333333333', 'Tina', '#e11d48');

insert into public.schedules (business_id, weekday, start_time, end_time)
select '22222222-2222-4222-8222-222222222222', d, '09:00', '18:00' from generate_series(1, 6) d;

insert into public.catalog_categories (business_id, name, sort)
values ('22222222-2222-4222-8222-222222222222', 'Manicure', 0), ('22222222-2222-4222-8222-222222222222', 'Pedicure', 1);

-- Catalog: a few services with add-ons so the services page, editor and (later) /book have data
insert into public.catalog_items (
  business_id, category_id, slug, kind, booking_mode, name, description, price_cents, price_type,
  duration_min, buffer_after_min, option_groups, custom_fields, featured, sort, is_visible
)
select '22222222-2222-4222-8222-222222222222', c.id, v.slug, 'service', 'appointment', v.name, v.description,
  v.price_cents, v.price_type, v.duration_min, v.buffer_after_min, v.option_groups::jsonb, v.custom_fields::jsonb,
  v.featured, v.sort, v.is_visible
from (values
  ('Manicure', 'gel-manicure', 'Gel manicure', 'Long-lasting gel color with cuticle care and shaping.', 4500, 'fixed', 60, 10,
   '[{"id":"g-length","name":"Nail length","required":true,"minSelect":1,"maxSelect":1,"options":[{"id":"short","label":"Short","priceDeltaCents":0,"durationDeltaMin":0},{"id":"long","label":"Long","priceDeltaCents":1000,"durationDeltaMin":15}]},{"id":"g-addons","name":"Add-ons","required":false,"minSelect":0,"maxSelect":null,"options":[{"id":"art","label":"Nail art (2 nails)","priceDeltaCents":800,"durationDeltaMin":10},{"id":"chrome","label":"Chrome finish","priceDeltaCents":1000,"durationDeltaMin":10}]}]',
   '[{"id":"inspo","label":"Inspiration photo","type":"file_upload","required":false,"placeholder":null,"helpText":"Optional: a photo of the look you want","maxLength":null}]',
   true, 0, true),
  ('Manicure', 'classic-manicure', 'Classic manicure', 'Shape, buff and polish.', 2500, 'fixed', 30, 5, '[]', '[]', false, 1, true),
  ('Manicure', 'custom-nail-art', 'Custom nail art set', 'Fully custom designs. Bring a photo and we will quote it.', 6000, 'starting_at', 90, 15, '[]', '[]', true, 2, true),
  ('Pedicure', 'spa-pedicure', 'Spa pedicure', 'Soak, scrub, massage and polish.', 5500, 'fixed', 50, 10, '[]', '[]', true, 0, true),
  ('Pedicure', 'vip-pedicure', 'VIP pedicure (by invitation)', 'Hidden from the menu; bookable by direct link.', 8000, 'fixed', 75, 10, '[]', '[]', false, 1, false)
) as v(category, slug, name, description, price_cents, price_type, duration_min, buffer_after_min, option_groups, custom_fields, featured, sort, is_visible)
join public.catalog_categories c on c.business_id = '22222222-2222-4222-8222-222222222222' and c.name = v.category;

insert into public.staff_services (staff_id, item_id, business_id)
select s.id, i.id, i.business_id
from public.catalog_items i
join public.staff s on s.business_id = i.business_id
where i.business_id = '22222222-2222-4222-8222-222222222222';

insert into public.option_group_templates (business_id, definition, sort)
values ('22222222-2222-4222-8222-222222222222',
  '{"id":"tpl-length","name":"Nail length","required":true,"minSelect":1,"maxSelect":1,"options":[{"id":"short","label":"Short","priceDeltaCents":0,"durationDeltaMin":0},{"id":"medium","label":"Medium","priceDeltaCents":500,"durationDeltaMin":5},{"id":"long","label":"Long","priceDeltaCents":1000,"durationDeltaMin":15}]}', 0);

-- ── Test Bakery: a food business taking pickup preorders (Phase 4) ─────────────────────────────
-- Tenant site: http://test-bakery.localhost:3000 (same owner login)
insert into public.businesses (id, slug, name, vertical, timezone, contact, address, brand, site, booking_settings, created_by)
values (
  '44444444-4444-4444-8444-444444444444', 'test-bakery', 'Test Bakery', 'food', 'America/Los_Angeles',
  '{"email":"owner@example.com","phone":"(555) 010-4040"}',
  '{"line1":"9 Baker St","line2":null,"city":"Santa Ana","state":"CA","postalCode":"92701","country":"US"}',
  '{"presetId":"warm-blush","mode":"light","palette":{"primary":"#b45309","secondary":"#d97706","background":"#fffbeb","surface":"#fef3c7","text":"#1c1917","muted":"#78716c","border":"#fde68a"},"fonts":{"heading":"Playfair Display","body":"Lato"},"buttonStyle":"rounded","logo":null,"heroImage":null,"showLogoInHero":true}',
  '{"tagline":"Cheesecakes and cupcakes, baked to order","description":"Order ahead and pick up fresh."}',
  '{"preorderLeadTimeMin":1440,"deposit":{"type":"percent","value":50},"payments":{"card":false,"zelle":{"enabled":true,"handle":"pay@testbakery.example","instructions":"Put your order number in the memo."},"cash":{"enabled":true,"handle":"","instructions":"Pay the rest at pickup."}},"policies":[{"key":"pickup_timing","title":"Pickup timing","body":"Orders must be picked up during the scheduled window."},{"key":"deposit_applied","title":"Deposit applied to total","body":"Your deposit is applied toward the total."}],"notifyOwnerEmail":"owner@example.com"}',
  '11111111-1111-4111-8111-111111111111'
);

insert into public.business_members (business_id, user_id, role)
values ('44444444-4444-4444-8444-444444444444', '11111111-1111-4111-8111-111111111111', 'owner');

insert into public.catalog_categories (business_id, name, sort)
values ('44444444-4444-4444-8444-444444444444', 'Cheesecakes', 0), ('44444444-4444-4444-8444-444444444444', 'Cupcakes', 1), ('44444444-4444-4444-8444-444444444444', 'Custom', 2);

insert into public.catalog_items (
  business_id, category_id, slug, kind, booking_mode, name, description, price_cents, price_type,
  option_groups, custom_fields, quantity_constraints, featured, sort
)
select '44444444-4444-4444-8444-444444444444', c.id, v.slug, 'product', 'preorder', v.name, v.description,
  v.price_cents, v.price_type, v.option_groups::jsonb, v.custom_fields::jsonb, v.quantity_constraints::jsonb, v.featured, v.sort
from (values
  ('Cheesecakes', 'classic-cheesecake', 'Classic cheesecake', 'New York style with a graham crust.', 4500, 'fixed',
   '[{"id":"size","name":"Size","required":true,"minSelect":1,"maxSelect":1,"options":[{"id":"6in","label":"6 inch","priceDeltaCents":0,"durationDeltaMin":0},{"id":"9in","label":"9 inch","priceDeltaCents":2000,"durationDeltaMin":0}]},{"id":"top","name":"Toppings","required":false,"minSelect":0,"maxSelect":null,"options":[{"id":"berries","label":"Fresh berries","priceDeltaCents":500,"durationDeltaMin":0},{"id":"caramel","label":"Salted caramel","priceDeltaCents":400,"durationDeltaMin":0}]}]',
   '[]', '{"increment":1,"min":1,"max":4}', true, 0),
  ('Cheesecakes', 'celebration-cake', 'Celebration cheesecake', 'Decorated for birthdays and parties. Final price depends on the design.', 6000, 'starting_at',
   '[]',
   '[{"id":"msg","label":"Message on the cake","type":"text","required":true,"placeholder":"Happy birthday, Ana!","helpText":null,"maxLength":40},{"id":"inspo","label":"Inspiration photos","type":"file_upload","required":false,"placeholder":null,"helpText":"Optional: up to 3 photos of the look you want","maxLength":null,"maxFiles":3}]',
   '{"increment":1,"min":1,"max":null}', true, 1),
  ('Cupcakes', 'cupcakes', 'Cupcakes', 'Sold by the half dozen.', 350, 'fixed',
   '[{"id":"flavor","name":"Flavor","required":true,"minSelect":1,"maxSelect":1,"options":[{"id":"vanilla","label":"Vanilla","priceDeltaCents":0,"durationDeltaMin":0},{"id":"choc","label":"Chocolate","priceDeltaCents":0,"durationDeltaMin":0},{"id":"redvelvet","label":"Red velvet","priceDeltaCents":50,"durationDeltaMin":0}]}]',
   '[]', '{"increment":6,"min":6,"max":48}', false, 0),
  ('Custom', 'custom-cake', 'Custom cake', 'Tell us what you have in mind and we will quote it.', null, 'quote',
   '[]',
   '[{"id":"describe","label":"Describe your cake","type":"textarea","required":true,"placeholder":null,"helpText":"Size, flavors, colors, servings","maxLength":1000}]',
   '{"increment":1,"min":1,"max":1}', false, 0)
) as v(category, slug, name, description, price_cents, price_type, option_groups, custom_fields, quantity_constraints, featured, sort)
join public.catalog_categories c on c.business_id = '44444444-4444-4444-8444-444444444444' and c.name = v.category;

-- Mornings Wednesday–Saturday hold 2 orders each; Friday and Saturday afternoons are unlimited
insert into public.pickup_windows (business_id, weekday, start_time, end_time, capacity)
select '44444444-4444-4444-8444-444444444444'::uuid, d, '10:00'::time, '12:00'::time, 2 from generate_series(3, 6) d
union all
select '44444444-4444-4444-8444-444444444444'::uuid, d, '15:00'::time, '17:00'::time, null from generate_series(5, 6) d;

-- A closure 9 days out, so the date strip shows a closed day
insert into public.time_off (business_id, starts_at, ends_at, reason)
values (
  '44444444-4444-4444-8444-444444444444',
  ((current_date + 9)::timestamp) at time zone 'America/Los_Angeles',
  ((current_date + 10)::timestamp) at time zone 'America/Los_Angeles',
  'Family event'
);

-- Local development bills in Stripe test mode: only test-mode subscriptions change businesses here
-- (hosted keeps the default, live). See migration 20261217100000_billing.sql.
update public.platform_settings set billing_livemode = false;
