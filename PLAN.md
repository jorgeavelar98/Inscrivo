# PLAN: Merge Preordy + Inscrivo into one platform ("Inscrivo") with Lumidara-style booking

## Context

Today there are three separate codebases:
- **Preordy**: food preorder SaaS (Next 14, CSS Modules, Supabase Edge Functions). Its URLs are `preordy.com/b/<slug>`, its branding is fixed, and its data lives in `public.*` of the **Business** Supabase project (`jqtqtwqndpyrashfjruq`).
- **InscrivoSites**: the website template. Each client gets its own Vercel project, content is one JSONB blob in `inscrivo.clients`, and owners log in with a password or magic link.
- **Inscrivo**: the marketing site and the operator leads admin (Next 16, Tailwind v4).

The goal is to generalize beyond food (nail salons, other services) with a booking flow modeled on Lumidara, per-business branding, `<name>.inscrivo.com` addresses, and websites and booking that work as one product. There are no live users, so backwards compatibility is not a concern, but **existing rows are preserved** (see Phase 0).

### Decisions made with the user
| Topic | Decision |
|---|---|
| Brand | **Inscrivo** only. Tenants live at `<slug>.inscrivo.com`. preordy.com 301-redirects to inscrivo.com. Platform name, domain and sender live in a single brand config (not hardcoded). |
| Architecture | **One platform app** in one repo. "Website" and "Booking" are per-business entitlements, not separate products. |
| Data | One shared catalog in the Business project. No sync or porting is needed because there is only one copy. |
| Hosting | One Vercel project: wildcard `*.inscrivo.com` plus custom domains looked up in the DB. |
| Auth | Supabase Auth. Owners and staff sign in with Google or an email magic link. Customers sign in with an **email or phone** OTP (no password). |
| Styling / backend | Tailwind v4. Next.js route handlers and server actions on Node, replacing the Deno Edge Functions. |
| Providers | Multiple staff, each with their own schedule. Customers choose "Any available" or a specific person. Solo businesses never see this step. |
| Payments | Stripe Connect card deposits, with a slot hold and grace period. Zelle, Venmo, CashApp and cash stay as manual methods. |
| v1 extras | Email reminders, customer accounts (cancel and reschedule), calendar sync (ICS feed). |
| Plans | Model `plan` and entitlements and gate features through them, but leave everything unlocked and **don't bill yet**. |
| Food | Scheduled pickup preorders only (the current Preordy model). No ASAP orders, no delivery. |

Lumidara reference (from its feature pages; no live demo exists): pick a service → tick add-ons → see only slots where the full duration plus buffer fits → verify by code with no account → agree to policies and fees → pay the deposit (the slot is held for a grace period) → the business is notified and confirms. The mini-site has services with photos and prices, a gallery, about and contact pages, and a free-tier platform badge. Renaming a subdomain keeps the old address working.

---

## Target architecture

**Repo:** `/Users/jorge/Documents/Repos/Inscrivo` becomes the platform. It is already on Next 16 and Tailwind v4, and its `AGENTS.md` says to read `node_modules/next/dist/docs/`; for example, Next 16 uses `proxy.ts` instead of `middleware.ts`. The Preordy and InscrivoSites repos become read-only references, archived after cutover.

```
src/app/
  (marketing)/          inscrivo.com: landing page, pricing (EN/ES; existing pages)
  (dashboard)/app/...   app.inscrivo.com: owner dashboard
  (ops)/ops/...         operator admin (leads, businesses); existing operator pages move here
  (tenant)/_t/[host]/   tenant site + booking, reached by rewrite
  api/                  stripe webhook, calendar ICS, schedules, uploads
src/proxy.ts            host routing (see below)
src/lib/
  brand.ts              platform brand config (name, root domain, logo, email from)
  tenant/               resolveTenant(host) → business, cached by tag
  catalog/ booking/ availability/ payments/ notifications/ auth/ rbac/
  db/types.ts           generated Supabase types
src/components/ui|site|booking|dashboard
supabase/migrations/    the only migrations folder for the platform
scripts/                onboard-business.ts (ported), migrate-legacy.ts, find-leads (ported)
```

**Host routing (`proxy.ts`):**
- `inscrivo.com` and `www.inscrivo.com` → marketing.
- `app.inscrivo.com` → dashboard.
- `<slug>.inscrivo.com` or a verified custom domain → rewrite to `/_t/<host>/…`.
- An old slug (from `business_slug_history`) → 301 to the current slug.
- `preordy.com/*` → 301 to inscrivo.com.
- Reserved slugs: www, app, api, ops, admin, mail, help, docs, status, blog.
- Locally, use `<slug>.localhost:3000`; Chrome resolves `*.localhost`.

**Tenant site = one renderer.** The InscrivoSites section components (Hero, CatalogSection, Gallery, About, Contact, Reviews, Credentials, BeforeAfter, ServiceArea map, SectionStack) are ported. Every business gets the mini-site: home, services or menu, gallery, about, contact, and `/book`. The **Website** entitlement unlocks a custom domain, the extra sections and pages, SEO controls, and removal of the platform badge. A linked business therefore gets booking at `theirdomain.com/book` with no cross-domain handoff.

**Theming:** `businesses.brand` holds logo, primary, secondary, background, surface and text colors, heading and body fonts, button style and hero. It is applied as CSS variables on the tenant layout and consumed through Tailwind v4 `@theme`. Reuse `THEME_PRESETS` from `Preordy/packages/shared/src/constants.ts` and InscrivoSites' `font-brand` approach. Platform pages use a separate `--platform-*` palette.

---

## Data model (Business project)

**Phase 0 preserves the current data.** In order:
1. `supabase db dump --data-only` for the `public` and `inscrivo` schemas, saved to a gitignored `backups/` folder.
2. `CREATE SCHEMA legacy_preordy` and `ALTER TABLE public.<t> SET SCHEMA legacy_preordy` for all 11 Preordy tables (vendors, vendor_members, vendor_invites, categories, items, pickup_windows, recurring_pickup_windows, blocked_dates, orders, category_option_groups, feature_flags_global). Their helper functions and policies move or are dropped with them, and the `order-attachments` and `storefront-assets` Storage buckets are left untouched until Phase 2 copies them.
3. Move `inscrivo.clients`, `client_hosting`, `client_secrets`, `client_billing`, `magic_links` and `photos` into `legacy_inscrivo` the same way.

`ALTER … SET SCHEMA` keeps the rows, ids and constraints. The legacy schemas are not exposed to PostgREST. `inscrivo.leads`, `inscrivo.stripe_events` and `lead_facets()` stay as the operator schema.

The repo's unapplied Preordy migrations (`20260506…security_scalability_fixes`, `20260507…capacity_enforcement`) are superseded: their intent (capacity enforcement, hardening) is built into the new schema. The remote migration history contains the old Preordy and Inscrivo versions, so the new repo starts with a baseline migration plus `supabase migration repair` for the old versions.

**New tables in `public`.** All have RLS. Tenant tables carry `business_id`, and ids are UUIDs.

| Table | Key fields |
|---|---|
| `businesses` | slug (unique), name, vertical (`food`/`beauty`/`services`/…), industry, timezone, contact, address, hours jsonb, `brand` jsonb, `site` jsonb (story, highlights, credentials, gallery order, reviews, seo, social links, announcement, service area, before/after), `booking_settings` jsonb (slot interval, min notice, max days ahead, daily cap, approval default, cancellation window, policies text, reminder schedule), `plan`, `entitlements` jsonb {website, booking, customDomain, removeBadge, deposits, staffCount}, status |
| `business_slug_history` | old_slug → business_id (redirects) |
| `domains` | hostname (unique), business_id, kind (`subdomain`/`custom`), verified_at, is_primary |
| `business_members` | user_id, role (`owner`/`admin`/`member`/`support`), status. Reuse `Preordy/packages/shared/src/rbac.ts` (`hasPermission`) |
| `member_invites` | token_hash (SHA-256), role, expires, accepted or revoked. Logic ported from the `invite-staff` and `accept-invite` functions |
| `catalog_categories` | name, sort, is_active |
| `catalog_items` | `kind` (`service`/`product`), `booking_mode` (`appointment`/`preorder`/`quote_request`/`display_only`), name, description, photos, `price_cents`, `price_type` (`fixed`/`starting_at`/`free`/`quote`), duration_min, buffer_after_min, available_weekdays, lead_time, approval_mode, deposit rule, `option_groups` jsonb (stable ids; options have `price_delta_cents` and `duration_delta_min`, so add-ons add time), `custom_fields` jsonb (text, textarea, file_upload, alphanumeric; reused for intake), `quantity_constraints` jsonb, tags, details jsonb (InscrivoSites `ServiceDetails`), featured, sort, is_active |
| `option_group_templates` | category-level reusable groups (from `category_option_groups`) |
| `staff` | name, photo, bio, color, member_id (nullable; staff may have no login), is_active |
| `staff_services` | staff_id, item_id, optional price and duration override |
| `schedules` | owner = business or staff, weekday, start_time, end_time (several rows per day for breaks) |
| `time_off` | business or staff, starts_at, ends_at, reason (blackouts) |
| `pickup_windows` | recurring weekly pickup slots with capacity (ported from `recurring_pickup_windows`), plus blocked dates through `time_off` |
| `customers` | business_id, user_id (nullable), name, email, phone, notes. Unique on (business_id, email) and on (business_id, phone) |
| `bookings` | `type` (`appointment`/`preorder`/`quote`), status (`awaiting_payment` → `pending` → `confirmed` → `ready` (preorder) → `completed`; also `declined`, `canceled`, `no_show`, `expired`), customer_id, staff_id, starts_at, ends_at, `blocked_range` tstzrange (ends_at plus buffer), `hold_expires_at`, frozen `items_snapshot`, `pricing_snapshot`, `payment_snapshot`, `answers` (custom fields), price adjustment, customer_notes, `audit` jsonb, `manage_token_hash` |
| `payments` | booking_id, provider (`stripe`/`manual`), method, amount_cents, status, stripe ids |
| `stripe_accounts` | business_id, account_id, charges_enabled, details_submitted |
| `notification_log` | booking_id, kind (confirmation/reminder/…), channel, sent_at, unique key for idempotency |
| `calendar_feeds` | business or staff, token_hash |

**Double-booking guard:** `EXCLUDE USING gist (staff_id WITH =, blocked_range WITH &&) WHERE (status IN ('awaiting_payment','pending','confirmed'))` (needs `btree_gist`). Expired holds stop blocking once a scheduled job marks them `expired`. The availability query also ignores holds past `hold_expires_at`. Preorder capacity is enforced inside a `create_booking` SQL function with row locks, which ports the idea from `capacity_enforcement.sql`.

**RLS:** helper functions `is_business_member(bid)` and `business_role(bid)`, as Preordy's `is_vendor_member()` and `vendor_role()` do today. Public `select` is allowed on active catalog, staff, schedules and businesses. Customers can read their own `customers` and `bookings` rows through `user_id = auth.uid()`. All booking writes go through server code using the service role after Zod validation. The Preordy RLS red-team suite (`Preordy/scripts/verify/`) is ported.

---

## Customer flows

**Appointment (`/book`, or `/book/<service>` deep link).** These are mobile-first full-screen steps with a sticky summary bar showing price and time.
1. **Service.** Category tabs and cards with photo, price, duration, and a "from" label for starting-at prices.
2. **Add-ons.** Checkboxes showing +$ and +min. Skipped if the service has none.
3. **Provider.** "Any available" or a staff card. Skipped when only one provider offers the service.
4. **Date & time.** Month or week strip with only bookable days enabled, then slot chips. A slot appears only when the full duration (service plus add-ons plus buffer) fits the staff schedule, the business hours, notice and horizon rules, the daily cap, and existing bookings.
5. **Details & verify.** Name plus email or phone, then a 6-digit OTP (Supabase Auth email OTP, or phone OTP through Twilio configured in Supabase, so no npm dependency). A returning customer who is already signed in skips this step.
6. **Intake & policies.** Custom fields such as a theme description or an image upload, the policy text with fee amounts, and a required "I agree" checkbox.
7. **Pay deposit.** Stripe-hosted Checkout on the business's connected account (direct charge). Hosted Checkout needs no per-domain registration for Apple Pay, Google Pay and Link, which embedded forms would need for every tenant subdomain and custom domain. The slot is held while the customer pays (`awaiting_payment`, at least 30 minutes because that is Checkout's shortest expiry), and the return page shows a countdown. When the business also has manual methods, the customer chooses; manual methods show instructions, and the business marks payment received.
8. **Confirmation.** Status (Confirmed, or Requested if approval is required), Add to Calendar (.ics), a manage-booking link, and a confirmation email.

**Preorder (food).** Menu → item sheet (options, quantity constraints, custom fields; ported from Preordy's `components/storefront/steps/*` and `CustomFieldRenderer`) → cart → pickup date and window (lead time and capacity, ported from the `check-availability` logic) → details and verify → policies → deposit → confirmation. Quote-request items stay `pending` until the business sets the final price (ported from `PriceAdjustmentModal`).

**Customer account (`/account` on the tenant host).** Shows upcoming and past bookings, cancel or reschedule within the cancellation window, and any balance due. Sessions are per host, which is fine because sign-in is by OTP.

## Owner dashboard (`app.inscrivo.com`)

Multi-business switcher, with nav gated by entitlements and `hasPermission`.
- **Calendar.** Day and week views with staff columns, a month view, counts strip, pending-confirmation badges, create or reschedule or cancel or no-show, and deposit and balance badges.
- **Bookings / Orders.** List with filters, plus a detail page showing the status transitions ported from `update-order-status`.
- **Customers.** Profile with history and notes.
- **Catalog.** One editor for services and menu items, evolving Preordy's `ItemStepper`, `StepBasics`, `StepOptions`, `StepInputFields`, `StepQuantity` and `StepPhotos`, plus duration, buffer and staff assignment.
- **Staff & hours.** Staff, weekly schedules, time off, and business hours (port `BusinessHoursEditor`).
- **Booking settings.** Rules, policies (`POLICY_PRESETS`), approval, deposits, payment methods, **Connect Stripe**, and reminder timing.
- **Website.** Branding (logo, colors, fonts, live preview), page content, gallery, domains (subdomain rename and custom domain), and QR code download. The forms are ported from InscrivoSites' `app/dashboard/forms.tsx` and `trust-forms.tsx`.
- **Settings.** Team and invites, plan and entitlements (read-only for now), and calendar feed links.
- **Onboarding wizard.** Business name → slug check → vertical template (food, beauty, services; seeds categories and sample policies) → branding → first service → share link.

---

## How to execute this plan

Work happens in this repo (`/Users/jorge/Documents/Repos/Inscrivo`), which becomes the platform. Do it on a branch (for example `platform-redesign`), never on `master`. Use `/Users/jorge/Documents/Repos/Preordy` and `/Users/jorge/Documents/Repos/InscrivoSites` as **read-only references** when porting code. Work one vertical slice at a time, run lint, typecheck and tests after each slice, and tick the boxes below as you go.

## Implementation phases (vertical slices; lint + typecheck + tests after each)

**Phase 0: Safety & foundation**
- [x] **(Applied remotely on 2026-12-12; see the status under Phase 2.)** Back up the data, move the old tables into the `legacy_preordy` and `legacy_inscrivo` schemas, and repair the migration history. Verify the row counts in the legacy schemas match the counts recorded now: 1 vendor, 1 member, 2 categories, 1 item, 5 orders, 5 recurring windows, and 3 Inscrivo clients.
- [x] Restructure the Inscrivo repo: route groups, `proxy.ts` host routing, `lib/brand.ts`, Supabase SSR clients, a ported Tailwind theme, the UI primitives (Button, Input, Modal, BottomSheet, Toast, ConfirmDialog, EmptyState, Spinner, StatusPill, rebuilt in Tailwind), and EN/ES i18n (reuse the `lib/i18n.tsx` pattern).
- [x] Rewrite `CLAUDE.md` for the platform and create `PLAN.md` with these checkboxes.
- [x] New dependencies to document in `PLAN.md`: `@supabase/ssr`, `@supabase/supabase-js`, `zod`, `stripe`, `resend`, `@date-fns/tz` + `date-fns` (timezone slot math), `vitest`, `@playwright/test`, `react-image-crop`. Installed: `@supabase/ssr`, `@supabase/supabase-js`, `resend`, `zod`, `stripe`, `date-fns`, `@date-fns/tz`, `react-image-crop`, `server-only`; dev: `vitest`, `@playwright/test`, `supabase` (CLI), `tsx`.

**Phase 1: Tenancy, auth, branding, site renderer**
- [x] Migrations for businesses, slug history, domains, members and invites, plus RLS.
- [x] Owner login (Google plus email magic link) and the onboarding wizard. Google sign-in is behind `NEXT_PUBLIC_GOOGLE_AUTH_ENABLED` until the provider is configured.
- [x] Branding editor, and the tenant mini-site at `<slug>.inscrivo.com` built from the ported InscrivoSites sections.

**Status at the end of Phase 1 (2026-12-12):**
- All schema migrations for Phases 1–6 are written and apply cleanly on the local stack: catalog, staff, schedules, time off, pickup windows, customers, bookings, payments, Stripe accounts, notification log, calendar feeds, storage buckets and RLS.
- The pure logic is written with tests:
  - the appointment availability engine (`src/lib/availability/appointments.ts`)
  - pickup options (`pickup.ts`)
  - pricing and deposits (`src/lib/booking/pricing.ts`)
  - the status machine (`status.ts`)
  - ICS output (`src/lib/ics.ts`)
- The catalog zod schemas are in `src/lib/catalog/schema.ts`.
- Onboarding already creates starter categories and items.
- Known gaps:
  - The `/ops` Clients page reads `inscrivo.clients`, which moves to `legacy_inscrivo`. It gets replaced in Phase 7.
  - Replaced images are not deleted from Storage.
  - There are no editors yet for highlights, reviews or the gallery.
  - The site's primary CTA is call or contact until `/book` exists.
  - There is no tenant `robots.txt` or `sitemap.xml` yet.

**Phase 2: Catalog**
- [x] Catalog tables and the editor. Migration `20261212000700_hardening.sql` fixes the tenant policy names and pins `search_path`s. Migration `20261212000600_catalog_editor.sql` adds `is_visible` and `archived_at` to items, the `reorder_catalog_categories` / `reorder_catalog_items` RPCs (security invoker, so RLS applies) and `inscrivo.leads.business_id`. The editor lives at `app.<root>/<biz>/catalog`, with Items, Option templates and Archived tabs. Logic: `src/lib/catalog/{model,present,data,actions}.ts`. New UI primitives: `ActionMenu`, `MoveButtons`, `SegmentedControl`.
- [x] Public services and menu pages. `/services` or `/menu` is chosen by `catalogPageKind()`, and the other path redirects. Item detail pages are at `/services/<slug>`; hidden items still open by link but are `noindex`. There is a home-page preview and a nav link, and catalog photos can feed the gallery. Reads are cached per business and expired by every editor action. Book and order buttons go to a `/book` placeholder until Phase 3/4.
- [x] `scripts/migrate-legacy.ts` (`npm run migrate:legacy`). It is a dry run by default and writes only with `--apply`. A non-local database also needs `--confirm-host=<host>`. The mapping is the pure `src/lib/legacy/plan.ts`, tested on a synthetic fixture; `tests/db/migrate-legacy.test.ts` runs dry run, apply and re-apply against the local stack.
  - A client and a vendor with the same slug become one business with the vendor's id. Preordy ids are kept, and every other row gets a deterministic id, so re-runs add nothing.
  - Price strings become cents, falling back to `quote`. Ranges become "from", with the original text kept in the description.
  - Files are copied, not moved, into `business-media/<id>/` and `booking-uploads/<id>/legacy/`. Leads get `business_id`.

**Status at the end of Phase 2 (2026-12-12):**
- Verified locally:
  - lint, typecheck, 143 unit tests and 10 DB tests (catalog RLS/RPCs, migrate-legacy).
  - Every catalog server action was called over HTTP against the dev server as the seed owner.
  - Tenant and dashboard pages were checked with curl.
- Not yet done:
  - The editor UI hasn't been clicked through in a browser, so photo upload inside the item editor is untested end to end.
  - Hosted (2026-12-12): every migration through `000700` is applied and the migration history is repaired.
  - `migrate:legacy --apply` ran against hosted. It created 3 businesses (simplycheesekake, feelingcoffee, arsenalroofingservices) with 32 items, 5 orders, 1 customer and hours. It copied 85 files, and every referenced image resolves. One JSON map file was skipped, because the new buckets only accept images and PDFs. A follow-up dry run adds nothing.
  - The old client sites, the operator Clients page and preordy.com can no longer read their moved tables. Accepted, since there are no live customers; the cutover is Phase 7.
  - `DATABASE_URL` in `.env.local` uses the session pooler (`aws-0-us-west-2`), because the direct host is IPv6-only.
- Deferred or known gaps:
  - Preordy one-off pickup windows are counted, not migrated (the platform has weekly windows only).
  - Per-item Preordy `leadTimeHours` overrides are not mapped, because their unit is ambiguous.
  - InscrivoSites owners without an account are reported, to be invited after cutover.
  - Migrated domains start unverified; Phase 7 verifies them.
  - The old buckets stay in place until cutover.
  - The script can't expire the Next cache, but new businesses have no cached entries.
- New dev dependency: `postgres` (postgres.js), which the migration script uses to read the legacy schemas, since they aren't exposed over the API.

**Phase 3: Appointment booking (core)**
- [x] Staff, schedules and time off (2026-12-13). `/[biz]/staff` (nav permission `staff:write`, limit `entitlements.staffCount`): add, edit, photo, color, active, reorder; per-person weekly hours (empty = business hours) through `save_staff_hours` (migration `20261213000100`); time off; services offered. A business with one provider for a service never sees the provider step.
- [x] `lib/availability/` as a pure function (rules, bookings) → slots, with thorough Vitest coverage of DST, buffers, add-on durations, multi-window days, "any provider", notice, horizon and cap (2026-12-13).
  - Slots carry each provider's own visit end (`endsByStaff`), so "any" works when providers' durations differ. New cases: staff time off, `24:00` closing, W4 hours combined with staff breaks, DST fall-back visit length, and a DST-day closure.
  - `src/lib/booking/plan.ts` turns DB rows into the engine's input. It covers: live vs expired holds, the daily cap counted the way `create_booking` counts it, providers (`providersFor`, `shouldAskProvider`, `pickStaffForAny` = least busy that day), pricing and first status (`planBooking`: approval from the item over the business, deposit collected by card (Phase 5), manual methods, or later), and booking references. 25 tests.
- [x] `create_booking` SQL function plus the exclusion constraint. (Done early, in migration `20261212000400_bookings.sql`.)
- [x] Booking rules editor: Settings → Booking (interval, notice, horizon, daily cap, approval, cancellation window, policies, deposit rule, manual payment methods).
- [x] Customer verification (2026-12-13): own OTP table `booking_verifications` (migration `20261213000200`, service role only, hashes only). A 6-digit code by branded email; 10-minute expiry, 5 attempts, 45-second resend cooldown, 5 codes per address and 10 per visitor IP per hour. Each try claims an attempt with a compare-and-swap before it is compared, so parallel guesses still get 5 answers; a code that fails to send is deleted. Success sets the httpOnly `inscrivo-booker` cookie (7 days) on the tenant host. Phone OTP (`src/lib/notifications/sms.ts`, Twilio REST) is behind `NEXT_PUBLIC_PHONE_OTP_ENABLED` plus `TWILIO_*` and has **not** been run against Twilio.
- [x] The `/book` flow (2026-12-13): `/book`, `/book/<service>`, `?item=` → `/book/<slug>`. Steps: service, add-ons, provider (only with more than one), date and time, details and verify, intake and policies, deposit (only with a deposit). Submit re-checks the cookie, prices and the slot on the server, then calls `create_booking`; a taken slot or full day sends the customer back to the same day. Intake files upload to `booking-uploads/<biz>/intake/` through a signed URL for verified customers only. Deposit seam: `src/lib/payments/deposit.ts` (card off until Phase 5); a manual deposit leaves the booking pending. Confirmation page, read-only `/booking/<token>` and `/booking/<token>/calendar` (ICS; no `.ics` suffix because the proxy skips paths with extensions).
- [x] Booking emails (2026-12-13): `src/lib/booking/emails.ts`, ported from Preordy (customer confirmed or requested, owner new booking, confirmed, declined, canceled), snapshot-tested; sent once per kind through `notification_log`. In development without `RESEND_API_KEY`, `MAILPIT_URL` delivers to Mailpit.
- [x] Dashboard bookings (2026-12-13): `/[biz]/bookings` with list filters (upcoming, needs answer, past, canceled), day view (a column per staff member) and week view, a detail dialog with history, answers and file links, and actions (confirm, decline, cancel, complete, no-show, deposit received, reopen) through `transition_booking` (migration `20261213000300`: compare-and-swap on status). It is server-only (migration `20261213000400`): the action checks the member's permission and the allowed transition, then calls it with the service role. Status emails go out on confirm, decline and cancel. A pending-count badge sits on the nav entry.
- [x] Booking screens follow what the business offers, not its plan alone (2026-12-13): Staff and Settings → Booking need an appointment service; Bookings needs one or existing bookings. Restaurants and quote-only businesses don't see them (`src/lib/booking/offers.ts`).

**Status at the end of Phase 3 (2026-12-13):**
- Verified locally: lint, typecheck, unit tests and DB tests (`tests/db/bookings.test.ts`: RLS red team, concurrent double booking, buffer, daily cap race, `transition_booking` membership and stale status).
- Browser checks (headless Chrome against a dev server on test-nails), covering:
  - a full booking with options and an emailed code
  - a double-booking race (the loser is told and kept on the same day)
  - DST Sundays 2027-03-14 and 2027-11-07, with times right on both
  - wrong code ×5 → locked, and the resend cooldown
  - an intake upload, the ICS file and the manage page
  - a manual deposit → pending → "Deposit received" → confirmed with an email
  - a cancel with a message, plus the day and week views
  - a second provider with "anyone available"
  - the Home tab
- Hosted (2026-12-13): migrations `20261213000100`–`000400` are applied, with their versions fixed to match the files. The verification codes table has RLS on and no grants for anon or members.
- Not done: phone OTP has never been run against Twilio.

**Phase 4: Food preorders**
- [x] Pickup windows, cart, options, quantity constraints and custom fields on `bookings` (`type='preorder'`) (2026-12-13).
  - Pure logic first: `src/lib/booking/order.ts` (`planOrder`: per-line item, quantity, options and answers checks; cart pricing; the largest item or business deposit wins; lead time = the longest; weekdays = the items' common days; any "from" or quote line makes an estimate, always pending, with its deposit asked for with the final price). `decideCollection` in `plan.ts` is shared with appointments. `ordersUsed` in `availability/pickup.ts` counts **orders**, not units, the way `create_booking` does.
  - Migration `20261213000500_preorders.sql`: `create_booking` reads the window and its capacity itself (never the payload), checks it belongs to the business, is active and matches the weekday and times, and counts orders under the advisory lock (`WINDOW_FULL`, `WINDOW_INVALID`). `transition_booking` re-checks capacity when an order is reopened. New `adjust_booking_price` (server only, compare-and-swap on status). `tests/db/preorders.test.ts`: 6 parallel orders on a 2-place window with a forged capacity → exactly 2.
  - Pickup times editor at `/[biz]/pickup` (weekly windows with capacity or unlimited, copy to weekdays; lead time and horizon `preorderMaxDaysAhead`; closures shared with Hours). A window that orders use is deactivated, not deleted. Settings → Booking shows for preorder businesses, without the appointment-only fields.
  - The `/order` flow (`/order/<item>` opens the item; `/book/<preorder item>` redirects there): menu with category chips → item sheet (options, quantity stepper honoring min/max/sets, note) → cart in `sessionStorage` → pickup day strip and windows with "N left" → details and email code (shared with `/book`) → per-item questions and policies → deposit → done, with the `/booking/<token>` manage page. The client sends ids, choices and the total it showed; the server reprices and refuses a different total (`price_changed`), re-checks the window (`window_full` sends the customer back to the same date) and calls `create_booking`. Questions (file answers included) come after verification instead of in the item sheet, because files can only upload for a verified customer.
  - Site buttons: `getPrimaryAction` shows "Order now" → `/order` when a listed preorder item has pickup windows and the business is food or has nothing to book; catalog Order buttons go to `/order/<slug>`; the owner's "Book online" choice also means ordering. Menu-only (Feeling Coffee) and quote-only (Arsenal) businesses keep Call or Contact.
- [x] Ready and complete statuses, and the price adjustment for quotes (2026-12-13).
  - `/[biz]/orders`: list (needs answer, upcoming, by pickup day, past, canceled) with a pending badge, and a printable prep sheet per pickup day (`buildPrepSheet`: per window, the same item and options summed, with order codes and notes).
  - Order detail with every line, per-item answers and history. Actions: mark ready, complete, decline, cancel, reopen, deposit received; `transitionBooking` now passes the booking's real type.
  - Final price (port of Preordy's price adjustment, no customer acceptance): an estimate is confirmed only through "Set price and confirm"; a confirmed or ready order's price can change. The deposit is recomputed with the order's rule unless already received (`adjustPricing`, tested).
  - Emails (snapshot-tested): order received or requested (estimates promise the price first, no deposit yet), owner new order, confirmed with the final price, its reason and deposit instructions, price updated, ready for pickup, declined and canceled with "Order again".

**Status at the end of Phase 4 (2026-12-13):**
- Verified locally: lint, typecheck, 389 unit tests and 51 DB tests.
- Browser checks (headless Chrome against a dev server on `test-bakery`, local stack only), covering:
  - a full order (cupcakes in sets of 6 plus a cheesecake with a size) with the emailed code, the Zelle deposit and the emails
  - a capacity-exhausted window: two customers on the last place, the loser told "just filled up" and the day greyed out
  - a quantity of 7 for sets of 6, and a total of $1, both sent in a rewritten request: both refused and nothing stored
  - a quote cake with a required question, then in the dashboard "Set price and confirm" ($95 with a reason), mark ready and complete, with each email in Mailpit
  - the prep sheet, the order manage page (no calendar file for orders) and the pickup editor saving a capacity the site picks up
  - a Test Nails appointment, to check booking still works
- Hosted (2026-12-13): migration `20261213000500_preorders.sql` is applied, with its version fixed to match the file. `create_booking`, `transition_booking` and `adjust_booking_price` run for the service role only.
- Known edge: a window whose start falls in a DST gap (2:00–3:00 AM on the spring-forward day) would be refused as `WINDOW_INVALID`; no real business has one.

**Phase 5: Payments**
Decided (2026-12-14): Accounts v2 with the full Stripe dashboard (the business owns fees, disputes and losses); direct charges through hosted Checkout; no application fee yet (`src/lib/payments/fees.ts`); the customer chooses card or a manual method; refunds per business (`depositRefund`); a payment after its hold expired brings the booking back if the slot still allows, otherwise it is refunded in full; operators can't onboard (the account is the owner's identity). Test mode only until go-live: outside `VERCEL_ENV=production` only `*_TEST` keys are read and live keys throw (`src/lib/payments/mode.ts`).
- [x] Slice 1, pure logic and schema (2026-12-14): `src/lib/payments/{mode,hold,fees,refunds,events}.ts` with tests; `depositRefund` in booking settings; the customer's `choice` in `decideCollection`. Migration `20261214000100_payments_connect.sql` (local only): `livemode` on `stripe_accounts` (key `(business_id, livemode)`), `payments` and `stripe_events`; Stripe ids, refunds and disputes on `payments`; service-role functions `claim_/finish_stripe_event`, `record_card_payment` (paid, reinstated after expiry, or `needs_refund`), `close_card_session`, `reserve_refund`, `settle_refund`. `tests/db/payments.test.ts`: 22 tests (parallel records and refunds, reinstatement against slot, daily cap and window, mismatches, RLS).
- [x] Slice 2, onboarding (2026-12-14): `/[biz]/payments` (owner and admin, `deposits` entitlement, businesses that take bookings) connects a v2 account and opens Stripe's onboarding link; status syncs on return, when stale, and from `/api/stripe/accounts` (thin v2 events, signature-checked, claimed once; route tests with signed events). Disconnect turns card deposits off. Settings → Booking: card toggle only when the account can charge (also enforced in `saveBookingRules`), and the refund rule. Browser check against the Stripe sandbox (local stack): Connect created a v2 test account, stored it with `livemode` false, logged `payments.connect`, opened Stripe's onboarding, and the page showed "Finish setting up Stripe" on return. Stripe's hosted onboarding was not completed, so the "charges on" state and the card toggle appearing are not verified in the browser.
- [x] Slice 3, deposit checkout (2026-12-14): both submit actions set `hold_expires_at` (card holds at least 30 min, Checkout's minimum, plus slack) and take the customer's `choice`; the server refuses a method the business didn't enable. A card pick creates a Stripe-hosted Checkout session on the business's account (card only, amount from the stored snapshot, idempotent per attempt) and redirects; if that fails the hold is released. "Placed" emails wait until the payment is recorded. `/booking/<token>/pay` applies the session on return (paid, expired, or refund when the hold can't be restored), shows the hold countdown with release, and offers pay-later for deposits still owed; `record_card_payment` confirms a pending booking paid later when the business confirms on its own. The manage page shows "Deposit paid" and the pay buttons. Account and manage-link reads opt out of Next's fetch memoization (a page re-reads them after syncing). Browser check against the Stripe sandbox (local stack, the sandbox account marked chargeable in the local DB only, since Stripe's onboarding wasn't completed): a booking and a bakery order paid with test card 4242 came back confirmed with the payment `succeeded`; a Zelle booking paid later by card went from pending to confirmed; the deposit choice renders at 360 and 390 px with no sideways scroll. Not checked: declined cards, abandoning until the hold expires, release, and paying after the hold expired (slice 4 webhooks and slice 6 tick cover the late paths). Decided 2026-12-14: deposits take cards only (Apple Pay and Google Pay included); Checkout hides Link (`wallet_options.link.display: 'never'`), which otherwise adds its own bank and Klarna options to card sessions. Follow-ups done: order wording in the deposit step and the order page title; database tests use expired times a day back, since Docker's clock can lag the host's.
- [x] Slice 4, `/api/stripe/webhook` (2026-12-14): Connect payment events, verified against `STRIPE_CONNECT_WEBHOOK_SECRET` (`_TEST` outside production), other-mode and platform events ignored, each event claimed once in `inscrivo.stripe_events` (500 on failure so Stripe retries). `src/lib/payments/webhook.ts` finds the business from the connected account and acts: checkout events read the session back from Stripe and go through `applySession` (paid, reinstated, or refunded in full when the hold was lost; a failed delayed payment closes as failed); `charge.refunded` / `charge.refund.updated` settle each refund, matching ours by the row id in its metadata so nothing is counted twice, and recording refunds made in the business's own Stripe dashboard; disputes set `dispute_status` and log `payments.dispute_opened` / `_closed`. Tests: 6 route tests (signatures, mode, duplicates, retry), 9 handler tests against the local database with Stripe stubbed. End to end against the Stripe sandbox with `stripe listen --forward-connect-to localhost:3000/api/stripe/webhook` (local stack): a payment made without returning to the site confirmed the booking; a $5 refund made through the API (as from the business's dashboard) produced one refund row; an expired session expired the hold; a payment after a lost hold was refunded in full once; Stripe's disputing test card set `needs_response`. Dispute emails come with slice 6.
- Deployment setup, decided 2026-12-14: wait until slices 5–6 are verified locally and the hosted migration is approved, then together: a sandbox Connect webhook at this branch's stable Preview URL (events in `PAYMENT_EVENT_TYPES`, `src/lib/payments/events.ts`), its secret and `STRIPE_SECRET_KEY_TEST` in Vercel Preview, and a Deployment Protection bypass so Stripe can reach it. Locally, `.env.local` has the Stripe CLI's forwarding secret (`STRIPE_CONNECT_WEBHOOK_SECRET_TEST`).
- [x] Slice 5, refunds and dashboard (2026-12-14): `refundDeposit` (`payments:manage`: owners, admins, operators in support mode, logged as `payments.refund`) refunds any part of a card deposit still refundable. `issueRefund` (`checkout.ts`) sets the amount aside first (`reserve_refund`), uses the row id as Stripe's idempotency key and in the refund's metadata, and marks the row failed if Stripe refuses, so the money can be refunded again. Decline and cancel on a card-paid booking or order open a dialog with "Refund the card deposit", on and in full by default, with an editable amount. The status changes first; a refund Stripe then refuses is reported ("try again from the booking"). Booking and order details show the card deposit (paid, refunded, on its way, a dispute warning, the Refund button) and a held booking's hold end. Lists show "Paid by card / Partly refunded / Refunded / Disputed" (`src/lib/payments/summary.ts`, tested). Payments has Stripe and History tabs: History lists card deposits and refunds in this deployment's mode, with All, Deposits, Refunds and Disputes filters (`src/lib/payments/history.ts`). The deposit step states the business's refund rule and cancellation window next to the card option (`refundPolicyText`, tested). It shows there, not as an extra item in the policies list the customer ticks, so the policy acceptance checks stay as they are. Tests: 487 unit tests, 84 DB tests (a new one: a member's own client reads the card summary and history; another business and the other mode see nothing). End to end against the Stripe sandbox (local stack, webhooks through `stripe listen`), signed in as the seeded owner at 390 px: a $5 refund from the booking on Stripe's async-refund test card was `pending` at first, then `succeeded` through the webhook, and the booking showed "Partly refunded · $5 refunded". "Cancel booking · Refund $20" canceled a 4242-paid booking and refunded it in full. History at 360 px has no sideways scroll. Not done: refund and cancellation emails to the customer (slice 6), the customer cancelling themselves (Phase 6 `/account`; the rule applies then).
- [x] Slice 6, tick and payment emails (2026-12-14): `/api/cron/tick` answers only to `Authorization: Bearer <CRON_SECRET>` (`src/lib/cron.ts`, tested; refuses everything without a secret of 16+ characters). `vercel.json` schedules it every 5 minutes (`schedules.tick`, a path target, GET; the team is on Pro). Holds already stop counting the moment they expire, so the tick only cleans up. `src/lib/payments/tick.ts`: expires stale holds; reads back card sessions still pending after 10 minutes and applies them (paid, or closed), expiring at Stripe first an open session whose hold has ended, so it can't be paid later; pay-later sessions are left open; fetches again from Stripe the payment events claimed but never finished (after 5 minutes, up to 8 attempts) and handles them. Emails (`src/lib/payments/notify.ts`, builders in `src/lib/booking/emails.ts`, each sent once through `notification_log`): the placed emails of a card hold say the deposit was paid by card; a deposit paid later tells the customer and the owner; every refund that goes through (ours or made in Stripe) tells the customer the amount, and money that couldn't be applied (paid after a lost hold, paid twice) gets its own wording; a dispute tells the owner, with Stripe's deadline. Tests: 494 unit tests, 91 DB tests (`tick.test.ts`, `payment-emails.test.ts`, email assertions in `webhook.test.ts`). End to end against the Stripe sandbox (local stack, a throwaway `CRON_SECRET` in the dev server's environment only): the route refused calls without the secret. With forwarding stopped, a paid session the webhook never delivered was confirmed by the tick, and the customer and owner got their placed emails ("Your $20 deposit was paid by card"). An abandoned session whose hold had ended was expired at Stripe. A second tick changed nothing. With forwarding on: a $5 refund made in Stripe emailed the customer "Test Nails refunded $5"; a payment after a lost hold whose slot had been taken was refunded in full and emailed "Your payment to Test Nails was refunded"; Stripe's disputing test card emailed the owner with the response deadline. All 28 events processed, none with errors. Not verified: the schedule on Vercel itself (needs a deploy; Preview schedules start inactive and are enabled in the dashboard or with `vercel schedules enable tick --git-branch <branch>`).
- [x] Review fixes (2026-12-14), migration `20261215021235_payments_fixes.sql` (applied to hosted on 2026-12-14 with approval; the file is named after the version hosted recorded): money not applied (a lost hold, a canceled booking, a deposit already paid) is refunded until all of it is set aside. `record_card_payment` answers `needs_refund` again on a repeat, with `due_cents`, and the tick refunds what `unapplied_refunds_due` lists (giving up after 5 refusals; History shows it as a pending refund until returned). A refund whose Stripe answer was lost (timeout, 5xx; `stripeRefused` in `src/lib/payments/stripe-errors.ts`) stays pending instead of failed, and the tick finds it at Stripe by metadata or asks again with the same idempotency key, so it can't be sent twice. `owedByCard` (`src/lib/payments/owed.ts`, pure) asks nothing on an estimate until the business sets the price, and `record_card_payment` refuses a pay-later amount other than what is owed. A hold past its end is checked against the day cap and pickup window like an expired one (`private.day_cap_full`, `private.window_full`). Each pending card session carries `reconcile_after` with backoff (`src/lib/payments/reconcile.ts`), so open or failing sessions never hold up newer ones. `stripe_accounts` is keyed by `account_id` (one active per business and mode), so a disconnected account's refunds and disputes still find the business. A repeat of an applied payment returns `from`, and its emails run again (sendOnce sends each once), so a delivery that failed after recording the payment still sends them.
- [x] Review fixes, second round (2026-12-15), migration `20261215045812_capacity_rules_and_stripe_sync.sql` (applied to hosted on 2026-12-15 with approval; the file is named after the version hosted recorded). Three rules now live in one place each:
  - Capacity: `private.place_conflict` (with `private.holds_place`) replaces the copies in `create_booking`, `transition_booking` and `record_card_payment`, and `private.day_cap_full` / `window_full`. The daily cap is read from the business's settings, never the payload (`submitBooking` no longer sends it), and counts appointments only. This fixes a late card payment for a pickup order being refunded as `hold_lost` against the appointments' cap. Decided: an owner's reopen overrides the daily cap but not a window's capacity.
  - Stripe state: events only name an object (`paymentEventResource` / `accountEventResource`); `syncStripeResource` (`src/lib/payments/sync.ts`, replaces `webhook.ts`) reads it from Stripe and stores it. Refunds and disputes keep `stripe_synced_at`, so a slower, older read changes nothing (Stripe documents no final status for either: a lost dispute can be won late, a refund can fail after succeeding). Disputes get `payment_disputes` (a payment can be disputed more than once); `payments.dispute_status` stays as the deposit's summary (`settle_dispute`), and the owner's email and the activity log follow `settle_dispute`'s `opened` / `closed`, so replays don't repeat them. A failed delayed payment is read from the session's PaymentIntent (`sessionState`). Card sessions, from the webhook, the tick and the pay page, go through `syncCheckoutSession`, and refunds through `settleRefund`.
  - Event inbox: `inscrivo.stripe_events` keeps the object (`resource_kind`, `resource_id`), `next_attempt_at` and `dead_at`. Both routes and the tick go through `processStripeEvent` (backoff with `backoffAt` from `src/lib/retry.ts`, given up on after 8 attempts). The tick takes `due_stripe_events` oldest first and replays account events too, with no `events.retrieve`. Unprocessed Connect events from before were marked dead (card sessions are still read back through `reconcile_after`).
  - Tests: 509 unit tests, 110 DB tests.
- [x] Review fixes, third round (2026-12-15), migration `20261215054526_booking_links.sql` (applied to hosted on 2026-12-15 with approval; the file is named after the version hosted recorded). Each fixed where the rule lives, so later emails and pages reuse it:
  - Booking links: `booking_links` (service role only) holds manage tokens issued after booking, next to `bookings.manage_token_hash`. `src/lib/booking/links.ts` (`bookingIdForToken`, `manageLink`) is the only place tokens are read or issued; the manage page, the pay page, Checkout and the calendar file all open a booking through it. Status, refund and deposit-paid emails now link to the booking (they had no link before).
  - Email facts: one builder (`bookingFacts` in `notify.ts`, `bookingEmailFacts` in `emails.ts`) replaces the dashboard's `statusFacts` and the facts both submit actions built inline. The deposit comes from `emailDeposit` (`deposit-facts.ts`, tested): when the business takes cards and the deposit can be paid later (`owedByCard`), emails offer the card next to any manual method, with a "Pay deposit · $X" button to `/booking/<token>/pay`. This fixes a confirmed estimate telling the customer the business would collect the deposit later.
  - Hold vs pay later: `paymentPurpose` (`owed.ts`) mirrors `record_card_payment`. A deposit paid later on a `ready` order now emails the customer and the owner; the tick keeps pay-later sessions open on every status in `PAY_LATER_STATUSES` (it expired them on `ready` orders).
  - Stripe mode: `cardSummary(rows, livemode)` counts only this deployment's mode, so the dashboard no longer shows another mode's payment as "Paid by card" (which made canceling fail with `not_found`). `stripeMode()` replaces the copies of `getStripe()?.config.livemode ?? null`.
  - Tests: 519 unit tests, 113 DB tests, 91 e2e. Browser check at 390 px against the local stack (card on through Settings → Booking, a fake chargeable account in the local DB only): "Set price and confirm" at $95 on a quote cake emailed Zelle plus "Or pay it by card online" and "Pay deposit · $47.50"; the link opened the pay page and the order page ("Pay deposit by card · $47.50"); a live-mode payment on the order showed no card badge and Cancel went through without a refund. Not re-run: paying through Checkout with that link (needs a Stripe-connected account).
- [x] Review fixes, fourth round (2026-12-15), migration `20261215064256_one_open_card_session.sql` (applied to hosted on 2026-12-15 with approval; the file is named after the version hosted recorded). Open card sessions now follow one rule, in one place:
  - `sessionPayable` (`owed.ts`, tested): a session may stay open while the booking owes exactly its amount by card and, for a hold, the hold hasn't ended. `settleSession` (`checkout.ts`) reads the session, expires it at Stripe if it fails that rule (or the caller is closing it), and applies what Stripe says. The tick, `startDepositCheckout` and `cancelHeldBooking` all go through it (the tick's own `reconcileOne` is gone).
  - Owner changes: `transitionBooking`, `adjustOrderPrice` and `disconnectStripe` call `closeUnpayableSessions`, which marks the booking's open rows due at once and settles them after the response (`after()`); the tick finishes anything left within 5 minutes. Canceling, declining, marking a deposit received or changing a price no longer leaves a payable Stripe page that would end in an automatic refund (and Stripe's fee).
  - One open session per booking: a unique partial index on pending card deposits. `startDepositCheckout` writes the row first and keys Stripe with `checkout:<row id>`, so a retry never repeats a key with other values (that locked a booking out of card payments for 24 hours). A failed create closes its row; a row never given a session is closed by the tick after `UNSTARTED_GRACE_MIN`. Two tabs at once: the second reuses the first's session or gets `conflict`.
  - Returned money: `returnedKind` (`unapplied.ts`, tested) is shared by the refund email and the pay page. A deposit paid twice now sends the customer to their booking with a notice (`?notice=paid_twice`) instead of "the time was no longer available… Book again"; other reasons get neutral wording with "View booking". The manage page's banner is a map of notices, ready for Phase 6's cancel and reschedule.
  - Tests: 523 unit tests, 119 DB tests (session closing after deposit received or a price change, a payable hold left open, the unique index, row-keyed starts after a failure, unstarted rows closed by the tick, `paid_twice` from the pay page's sync), 91 e2e. Browser check at 390 px against the local stack: the `paid_twice` notice in English and Spanish, no sideways scroll, an unknown notice shows nothing. Not re-run: a real Stripe sandbox Checkout.
- [x] Review fixes, fifth round (2026-12-15), no migration. Each a rule later features reuse:
  - Money first, follow-ups never fail the action: `followUp` (`src/lib/follow-up.ts`). `transitionBooking` refunds right after the status change, then closes payment pages and emails. `notifyBookingPlaced`, `notifyStatusChange` (which now builds its own facts) and `closeUnpayableSessions` can't throw, so a failed read after the change no longer skips the owner's refund or tells a customer their placed booking failed.
  - Who may act, money included: `planOwnerAction` returns `permissions`; declining or canceling a booking that holds card money also needs `payments:manage` (decided 2026-12-15: only staff who can refund may close it). The server refuses with `refund_permission`; the dashboard shows only what the member may do (`ownerActionsFor`, shared by both detail views through `useOwnerActions`) and says why. The estimate rule moved there too. Dashboard pages pass the member's `role`.
  - One email rule per status change: `statusEmailFor(from, to)`. A card payment that confirms a pending request (read from its audit entry, `paymentChange`) sends the customer the confirmation, showing the deposit as paid, instead of only "deposit received".
  - Back from Stripe: both flows leave through `goToCheckout`, which turns their history entry into the pay page (`payCanceledPath`, the same page as Stripe's own back link) and reloads a page restored from the back-forward cache.
  - Tests: 533 unit tests, 124 DB tests (new `owner-actions.test.ts`: a member refused on a card-paid booking but not on a Zelle one, the owner's refund going through when the email facts fail; the confirmation after a later payment; notify helpers not throwing), 91 e2e. Browser check at 390 px against the local stack: a member sees no Cancel on a card-paid booking and the note, still sees it on a Zelle-paid one; the owner's Cancel asks about the refund; the pay page Back lands on shows the hold and both choices. Not run: Back from a real Stripe Checkout page.
- [x] Review fixes, sixth round (2026-12-15), migration `20261215183441_booking_version` (applied to hosted 2026-12-15, version matches the filename). Each gap fixed for its whole class, not only the reported instance:
  - Changes on what the caller saw: `bookings.version` (bumped by a trigger on every update). `transition_booking` and `adjust_booking_price` take `p_expected_version`, refuse with `STALE` under the row lock, and return the new version. Every status and price change goes through `src/lib/booking/change.ts`; ESLint forbids the database functions anywhere else. The dashboard sends the version it showed, and the owner gets the new `changed` error ("This changed since you opened it…") instead of "That already exists". A price change or "Deposit received" made before a card payment landed can no longer overwrite it and ask the customer to pay again. The payment side already re-checks under the lock (`record_card_payment`), so the race is closed both ways.
  - Card sessions and changes: the customer letting a hold go and a hold released after a failed start go through `change.ts` too, which closes open sessions. A session started while the booking changed is checked once its row knows it (`startDepositCheckout`), and is expired before its URL is handed out. Letting a hold go that a payment beat reports `paid`, not `canceled`.
  - Emails a Stripe event triggers retry with the event: `followUp(…, onFailure)`. The webhook and the tick's replays pass `'throw'`, and requests keep logging. `sendOnce` takes back a send that failed or was abandoned mid-way (10 minutes), and doesn't retry one the provider refused for good (`sendEmail`'s `permanent`). Refund and dispute emails are decided from current state (a refund that succeeded, a dispute still open), so a retried event sends what an earlier try missed. Several emails of one trigger are all tried before a failure goes through (`settleAll`).
  - One mode never changes the other: disconnecting Stripe no longer turns off the card switch shared by Preview and production. Card availability per mode was already `cardDepositsAvailable`, and Settings shows the switch only when this mode's account is ready. Audit: every payments, accounts and events query, and every tick job, is filtered by mode or keyed by ids from rows that are.
  - Tests: 534 unit, 133 DB, 91 e2e. New DB tests:
    - "Deposit received" and a price change refused after a card payment (through the action and in the database);
    - every update bumps the version;
    - a hold let go while its session was being started (the URL is never handed out, and the test fails without the fix);
    - a failed email sent on the event's retry, and only what was missing;
    - a refund email retried from a later report;
    - an abandoned claim taken over, but not one being sent;
    - a refused email not retried;
    - disconnect leaving the switch on.
    Browser check at 390 px against the local stack: confirm; a stale "Deposit received" refused with the new message, with the open booking refreshing to "Received"; "Set price and confirm" on an order.
- [x] Review fixes, seventh round (2026-12-15), migration `20261215212248_email_outbox` (applied to hosted 2026-12-15 with approval, version matches the filename). Each fixed as a rule with a guard, so the same bug can't come back elsewhere:
  - **Emails survive failures** (a paid booking's confirmation could be lost when a request held it and its send failed). `notification_log` is now an outbox (`src/lib/email/outbox.ts`):
    - Triggers queue, then send at once. The tick sends what is still due, with backoff, and gives up after `MAX_EMAIL_ATTEMPTS`.
    - Claims are atomic (`claim_email`, `claim_due_emails`, server-only), and one abandoned for 10 minutes is taken over.
    - Templates (`src/lib/booking/email-jobs.ts`) build from the booking as it is at send time and drop an email that is no longer true.
    - Manage tokens are never stored: a retry issues a new link.
    - `sendOnce`, `settleAll` and `emailSent` are gone. ESLint allows `sendEmail` only in the outbox, sign-in codes and invites.
    - The order price dialog says "We emailed" only when the email went out (`useActionRunner`'s `success` can depend on the result).
  - **Card amounts Stripe can charge:** `cardChargeable` (`owed.ts`, 50¢ to $999,999.99), used by `depositOptions` and `owedByCard`. A 40¢ deposit goes to the manual methods, or the business collects it.
  - **Leaving for another site:** `leaveFor` (`src/components/ui/leave.ts`) reloads a page restored by Back. The pay page's Pay button now uses `goToCheckout`, and Stripe onboarding uses `leaveFor`. ESLint forbids `location.assign` / `replace` / `href =` elsewhere.
  - **Refund results:** `refundOutcome` (`refunds.ts`), an exhaustive map. A refund another one beat (`too_large`) is no longer reported to the owner as sent, by the cancel or decline dialog or the Refund button.
  - **Found by my own review of the whole diff, fixed the same way:**
    - "Let go" on a hold whose session never reached Stripe said canceled but kept the slot. With `close`, `settleSession` now always ends the hold (`endHold`, shared with "Let go" and a failed start), whatever state the session row is in, and a disconnect ends such holds too.
    - A Resend setup problem (an unverified domain, testing mode) was treated as "refused for good" and dropped every email. Every provider error is now retried; only "no email service" outside production stops.
    - A customer who picked card when card stopped working meanwhile was booked as "collected later". A pick the plan doesn't collect is now refused (`refuseUnofferedChoice`), and only a booking with no deposit ignores it.
    - A retried "deposit received" could arrive after a cancel and refund. It is now sent only while the deposit is held for a booking that still stands.
  - Tests: 543 unit, 141 DB, 91 e2e. New DB tests:
    - a failed email sent by the tick, once;
    - the reported race (a request holding the email fails while the webhook comes in);
    - two senders at once;
    - abandoned versus live claims;
    - refused, unbuildable, no-longer-true (a status, a deposit since refunded) and last-attempt emails;
    - a never-started session closed by "Let go" or a disconnect ending the hold;
    - no token stored, with a retried link that still opens the booking;
    - a refund beaten by another one.
    Each failure test was checked to fail with the fix broken.
  - Browser check at 390 px: an order's price saved while the email service was down says "Price saved", not "We emailed"; the real tick route delivered the email to Mailpit once due, and only once.
- [x] Review fixes, eighth round (2026-12-15), migration `20261215230000_customer_locale` (applied to hosted 2026-12-15 with approval, version matches the filename). Both were a fact decided at one moment and trusted later; each now lives in one place that everything reads when it decides:
  - **The customer's language** (a card-paid booking's confirmation went out in the business's language when the Stripe webhook queued it before the pay page did). It is now stored on the customer (`customers.locale`, written by `upsertCustomer`, the latest booking's wins), and every customer email reads it at send time: placed, status, deposit paid, refund. Owner emails use the business's language. `customerLocale`, `params.locale` and `PaidHooks.locale` are gone, so no trigger carries a language anymore. Status emails now reach customers in their own language too.
  - **Card availability** (a customer could still start a card payment after the owner turned card deposits off). `cardPayable(booking, takingCards)` (`owed.ts`) is the one card rule; `owedByCard` is private to `owed.ts`. Used by:
    - the pay page and the manage page;
    - email deposit facts;
    - `startDepositCheckout`, which refuses with `not_available`;
    - `sessionPayable`: the tick, reusing a session, and the check after a session starts.

    A held booking still finishes paying, since card was offered when it was placed. Money paths read the business's settings and account fresh (`cardDepositsAvailableNow`); pages read them cached (`cardDepositsAvailable`), both through `takesCardDeposits`. Saving booking settings (`updateBusiness`) re-checks open sessions at once, so a pay-later session closes without waiting for the tick.
  - The pay page no longer shows the booking flow's "That time isn't available anymore." when nothing is left to pay by card: it reloads and shows where the booking stands.
  - **Found by the review of this round, fixed the same way:**
    - Emails were dropped once a business was suspended or lost the booking entitlement, including dispute alerts and refund emails. Templates now read the business whatever its status (`loadBusiness`, `src/lib/businesses/load.ts`, shared with the money paths' card check).
    - The pay page told a customer "You let the time go" for any canceled booking that still owed its deposit, including one the business canceled. How a card hold ended is now `holdEnd` (`status.ts`, from the audit, carried on the customer's booking read); anything else goes to the booking's own page.
    - A deposit the owner marked received by hand kept `method: 'card'` from a card hold that had ended, so the customer's email said it was paid by card. The snapshot for money received by hand is now written in one place (`depositReceivedByHand`), and the snapshot type says what `method` means.
  - Tests: 553 unit, 152 DB, 91 e2e. New DB tests:
    - Pay refused after the switch goes off, with no payment row and no Stripe call;
    - a hold still starts;
    - an open pay-later session closed by the tick and when the customer comes back, while a hold's session stays open;
    - saving rules marks sessions due;
    - Spanish emails through the webhook path, status, refund and retry;
    - the business's language for a customer without one;
    - the language stored for new and returning customers;
    - refund and dispute emails sent for a suspended business and for one without bookings;
    - a hold the customer let go told apart from a booking the business canceled;
    - a deposit received by hand after a card hold ended, recorded and emailed as not paid by card.

    Each was checked to fail with its fix removed. A shared `changeBookingSettings` test helper replaces three hand-written copies.
  - Browser check at 390 px, local stack:
    - a booking made in Spanish stored `es`; the customer's confirmation and the cancel email the owner triggered from an English dashboard arrived in Spanish, and the owner's in English;
    - with the pay page open, the owner turned cards off in another tab; Pay was refused, no payment started, and the page reloaded without a Pay button;
    - after the owner canceled a booking from the dashboard, its pay link went to the booking page, which says it was canceled.
  - **Found by the next review, fixed as rules:**
    - **A refund Stripe made is what happened.** Recording Stripe's answer failing (the database briefly unreachable) told the owner the refund failed, and their retry could refund the customer twice. Stripe's answer is now the result (`recordAnswer`, `checkout.ts`). The row stays set aside until the tick records it, and a refusal counts as failed only once it is recorded, since until then the tick asks Stripe again.
    - **Let go never releases a time Stripe can still be paid for.** When Stripe didn't answer the expire call, the hold ended while its Checkout page stayed open. The hold now ends only once the session can't take money; otherwise the customer is asked to try again.
    - **A refused pick reloads the options.** Card turned off after the page loaded refused the booking with "Card payments aren't available right now" on every retry. The refusal is now `payment_changed`: the booking and order flows reload the ways to pay, go back to the deposit step, and say the way to pay just changed.
    - **The hold covers the whole request.** The hold was computed at the start of the submit with 45 s of slack, so a slow submit could leave no time for Checkout's 30-minute minimum. The hold now has `REQUEST_MAX_MINUTES` (the 300 s function limit) of slack, so the session the submit starts always fits.
    - **The tick never lets one row hold up the rest.** Card sessions were pushed back only after the whole batch, so a run cut short read the same rows first every time. Now:
      - every row is pushed back *before* it is worked on;
      - every step (sessions, refunds, events, emails) starts no row past one deadline (`tickDeadline`, `src/lib/cron.ts`);
      - the payment steps run side by side;
      - the email step claims one email at a time and sends every row a claim returns. A claim can return more than its limit: the old code took only the first, leaving the others claimed and unsent.
  - Tests: 553 unit, 159 DB, 91 e2e. New DB tests:
    - a refund recorded late is still sent, isn't refunded twice, and the tick records it;
    - an unrecorded refusal stays on its way, and a recorded one fails;
    - Let go with Stripe not answering keeps the hold, and a retry releases it;
    - each session is pushed back before Stripe is read;
    - no session and no email is started past the deadline.

    Each was checked to fail with its fix removed. Browser check at 390 px: the customer picked Card, the owner turned cards off in another tab, and Continue to payment then showed the deposit step with Zelle only, the new message, and nothing booked. Requesting with Zelle then booked.
  - **Found by the review after that, fixed as rules:**
    - **Booked only the way the page showed.** Only a customer's pick was checked, so a customer told "the business collects it later" was sent to Stripe if cards came on before they submitted. Every submit now sends the collection its page showed (`shownCollection`), and any difference is `payment_changed` (`refuseChangedCollection`), in both directions and for a deposit the page never showed.
    - **A failed read is never "not found".** `bookingIdForToken` dropped its read errors, so a database hiccup made a just-placed card booking "not found" and released its hold. The same flaw was in the Stripe sync (an event finished as "not ours", a refund recorded twice), the booking read emails are built from (an email given up for good), and other single-row reads. All of them go through `maybeOne` (`src/lib/supabase/read.ts`) now, and ESLint requires it in the payment, booking, email and business code, with a test that the rule catches each form.
    - Tests: 627 unit, 189 DB, 109 e2e (with the Phase 6 work in the tree). Browser checks at 390 px, both directions:
      - card picked, then cards turned off: the customer is told, and Zelle is offered;
      - "the business collects it later" shown, then cards turned on: the customer isn't sent to Stripe, is told, and card is offered.

      Nothing was booked either time.
- To go live with Phase 5: done on 2026-12-14: `CRON_SECRET` is in `.env.local` and in Vercel (Production and Preview, separate values, sensitive), and `20261214000100_payments_connect` is applied to hosted (version matches the filename). Still to do: the deployment setup above. Live keys and the live webhook only at go-live.

**Phase 6: Customer accounts, reminders, calendar sync**
Decided (2026-12-15): the emailed manage link alone may cancel and reschedule (no sign-in needed); a cancel after the window is the business's choice (`lateCancel`, default block: the customer contacts the business); a request not answered yet can be withdrawn any time with its card deposit refunded in full, or follow the confirmed rules (`requestWithdraw`, default any time); a reschedule keeps the status (no new approval) and deposit; orders cancel only, never change pickup time; feeds show the customer's name only; owners and admins (`settings:write`) make and reset feeds; pending requests get no customer reminder, the business is reminded to answer them instead.
- [x] Slice 1, pure logic (2026-12-15): `planCustomerAction` / `customerActionsFor` (`src/lib/booking/manage.ts`, tested in `customer-actions.test.ts`): cancel from pending or confirmed (never ready; a held booking is let go on the pay page), reschedule appointments only, inside the window, while `allowCustomerReschedule`; the refund by `refundOnCancel`, or the whole card deposit for a withdrawn request; a deposit received by hand is reported as the business's to return. `rescheduleAvailabilityInput` (`plan.ts`): the visit as booked (its own length and buffer), its own time and cap place left out. `dueReminder` (`src/lib/booking/reminders.ts`): due `h` real hours before, skipped when the booking got its time (or, for the customer, was confirmed) after that moment, only the latest when several are due. `feedEvents` (`src/lib/calendar/feed.ts`). `ics.ts` folds by octets (names like "José" broke the 75-octet limit) and writes `SEQUENCE`. Settings → Booking: what happens after the window, unanswered requests, and up to 3 reminder times; the deposit step says a request can be withdrawn for its whole deposit. Checked at 360 px (labels shortened to fit).
- [x] Slice 2, migration `20261215235000_customer_changes.sql` (local only): `reschedule_booking` (service role only; version, status, the staff member's business, expired holds, `place_conflict` leaving the booking out, `SLOT_TAKEN`), called only by `changeBookingTime` (`change.ts`; ESLint covers it); `business_activity.via` accepts `customer`; one live feed per business and staff member, `last_fetched_at`; the `starts_at` index covers ready orders. `tests/db/customer-changes.test.ts`: 12 tests (a race for one time, a stale version, the buffer, the cap without itself, another business's or an inactive staff member, anon and members can't call it, feed RLS and uniqueness). Each guard's test was checked to fail with the guard removed (version, staff, self-exclusion, cap, status, expired holds).
- [x] Slice 3, the customer cancels (2026-12-15): `cancelMyBooking` (`src/lib/booking/customer-actions.ts`), from the manage link (or, in slice 5, the signed-in customer: `customerBookingId` in `customer.ts`). Planned again on the booking as it is now, refused (`changed`) unless the version and the refund the page promised still match; then `changeBookingStatus`, then the refund (`issueRefund`, actor `customer`, read through `refundOutcome`; a refusal or error leaves the booking canceled), then the emails (`customer_canceled_self`, `owner_customer_canceled`: what was refunded, kept by the policy or a late cancel, or paid by hand and the business's to return), `recordActivity` (`via: 'customer'`) and `expireBusiness`. The booking page is now `ManagedBookingView` (shared with /account): Cancel / Withdraw request / Cancel order with a confirm step that states the money; after the window, "contact the business" with Call and Email links; a refund row once money goes back. Payments → History shows a customer's refund as "by the customer". Checked: `cancel-my-booking.test.ts` (8 tests; the version check, the promised refund, change before money, a refund failure not failing the cancel, each checked to fail when removed), email tests EN/ES, `tests/e2e/mobile/manage.spec.ts` at 360 and 390 px (cancel, withdraw, blocked late cancel, order), and by hand at 360 px: both emails arrived in Mailpit, the activity row was written. Not checked: a real card refund through Stripe (the local dev server has no Stripe keys, and test-nails has no test-mode connected account); the refund path is covered only by the unit test with Stripe mocked.
- [x] Slice 4, the customer moves an appointment (2026-12-15): `/booking/<token>/reschedule` with `RescheduleFlow` on the time picker shared with /book (`TimePicker.tsx`, its loader passed in). Times come from `getMoveTimes` (`move.ts`: /book's rules for the visit as booked, its own time and cap place left out; its own provider while active, or anyone offering the service when that's someone else too, `moveProviders`); `rescheduleMyBooking` checks the version and the rules again, the time against the times as they are now (`pickMove`), then `changeBookingTime`. The status and deposit stay; the audit keeps the old and new start (shown in the dashboard's history); `customer_rescheduled` / `owner_customer_rescheduled` emails, only while the booking is still at that time. Checked: unit tests (`customer-changes.test.ts`, `moveProviders`), the phone test (move at 360 and 390 px), and by hand at 390 px: the row moved with its 5-minute buffer and a new version, both emails arrived. Not checked: a business with several providers moving to "anyone" in the browser (test-nails has one provider; the rule is unit-tested).
- [x] Slice 5, `/account` (2026-12-15): "My bookings" (or "My orders") in the site header where the site takes bookings; signed out, the booking flow's emailed code (`BookerSignIn`, pulled out of `DetailsStep`, same limits and 7-day cookie, per business); signed in, upcoming and past bookings and orders for this business only (`customerAccountRows`, by business and the verified customer; `accountSections`, tested), with "Pay deposit" by the card rule; each opens `/account/<reference>` with the same view and actions as its manage link (`ManagedBookingView`, key `{ reference }` checked against the sign-in on every action), its own calendar file and reschedule page, and Pay through a new link to the pay page (`issueManageToken`, purpose `account`). Sign out ends the device's session. The manage page links "See all your bookings". Checked: `tests/e2e/mobile/account.spec.ts` at 360 and 390 px (sign in with the Mailpit code, the list, the calendar file, cancel, sign out, a booking's page and file refused after sign out) and the desktop header test; by hand at 390 px. E2E teardown now also clears fixture addresses' sign-in codes (the hourly limit per requester is 10, and every run comes from 127.0.0.1). A custom domain and the `<slug>` address each need their own sign-in (the cookie is per host).
- [x] `/account`, and cancel or reschedule rules.
- [x] Reminder emails from the scheduled tick (2026-12-15, slice 6): a third tick step, `queueDueReminders` (`src/lib/booking/reminder-tick.ts`), reads bookings and orders of the next 7 days (not suspended businesses), soonest first a page at a time until the deadline, asks `dueReminder` with the business's reminder times, queues each due reminder in the outbox under `reminder:<id>:<h>h:<start ms>` (or `owner_pending:…` for a request still unanswered: the business is asked to confirm or decline it, the customer gets nothing), and sends them at once until the deadline. Templates `reminder` (confirmed bookings and ready orders: the deposit still owed and a card link by the card rule, "you can change or cancel it" only while the rules allow; a new link recorded as `reminder`) and `owner_pending` are true only while the booking still has that status at that start time. Checked: `tests/db/reminders.test.ts` (4 tests: once under two ticks at once and a later one, in the customer's Spanish; the business for a pending request; a move drops the old reminder and keys a new one; a cancel drops it; the time check, the status check and the start in the key each checked to fail when removed), the email builders' tests, and the real tick on the local dev server: a confirmed booking 23 hours out (placed two days earlier) got its reminder in Mailpit, and a second tick sent nothing. Not checked: the schedule on Vercel.
- [x] ICS feeds at `/api/calendar/<token>.ics` per business or staff member (2026-12-15, slice 7). Settings → Calendar (owners and admins, `settings:write`, businesses with bookings; tab and page guarded alike) makes, renews or turns off a feed for the business and for each active staff member; the URL is shown once (only its hash is stored), with Copy, a `webcal://` link and a note on Google's slow refresh. The route answers only a live token (anything else, a reset or turned-off feed, a suspended business or a staff member who left: 404), with bookings from 30 days back to a year ahead (a staff feed only theirs), the service and the customer's name only, requests TENTATIVE, cancels left out, refresh every 15 minutes, `Cache-Control: private, max-age=300`; `last_fetched_at` is written at most hourly. Checked: `tests/db/calendar-feeds.test.ts` (7 tests: a member is refused; contents, with no email, phone or notes; staff scope; a new link stops the old one, turning off stops it; malformed tokens; a staff member who left; the hourly mark; the revoked check, the staff scope, the active check, revoking the old link and the hourly mark each checked to fail when removed), `tests/e2e/mobile/calendar.spec.ts` at 390 (get a link, fetch it from the dev server, renew it, the old one 404s, turn off) and the page in the 360 and 390 sideways-scroll checks; the page and link dialog looked at by hand at 360. Not checked: subscribing in a real calendar app (Google, Apple), which needs a public URL.

- [x] Hosted: migration `20261215235000_customer_changes.sql` applied (2026-12-16, approved; version set to match the filename). Checked on hosted: `reschedule_booking` runs only for the service role, `via` accepts `customer`, the feed index and `last_fetched_at` exist, and the security check shows no new warnings. Phase 6 code is not deployed yet; it needs this migration: the feed route reads `calendar_feeds.last_fetched_at`, customer activity needs `via = 'customer'`, and moves need `reschedule_booking`. Not checked anywhere: a real Stripe card refund from a customer's cancel (no test connected account locally), a move to "anyone" with several providers in the browser, the tick's schedule on Vercel, and subscribing to a feed in a real calendar app.
- [x] Review fixes (2026-12-15):
  - Customer identity: a phone typed with an email sign-in could pull an SMS customer's bookings into the typist's /account. Now `customers.phone_verified_at` marks a phone verified by SMS, only verified phones are unique and sign anyone in, and `findCustomerByBooker` (`customers.ts`) is the one lookup (sign-in, booking flow prefill, `upsertCustomer`). Migration `20261215235500_customer_identity.sql`.
  - Reminder schedule: the tick re-scanned every booking of the next 7 days and re-claimed already-sent reminders every run. Now `booking_reminders` holds when to look at each booking next (`nextReminderAt`, tested), triggers mark a booking again when its time, status or confirmation, or its business's reminder times or status, change, and the tick claims only due rows (`claim_due_reminders`, lease) and writes the next time per revision (`schedule_reminders`). `queueEmails` returns the keys it queued, and the tick sends only those. Migration `20261215235700_reminder_schedule.sql`.
  - The reschedule page recovers from a refusal like the booking page: `useBookingChange` + `refusalRecovery` (`manage.ts`, tested), with `SiteAlert` for the message (booking, order, manage and reschedule flows).
  - Tests: `tests/db/customer-identity.test.ts`, four schedule cases in `tests/db/reminders.test.ts`, an e2e move after the booking changed under the open page.
- [x] Hosted: migrations `20261215235500_customer_identity.sql` and `20261215235700_reminder_schedule.sql` applied (2026-12-15, approved; versions set to match the filenames). Checked on hosted: `phone_verified_at` exists, `booking_reminders` has RLS on and holds the one upcoming booking, and the claim function is not callable by anon. Security advisors: no new warnings (`booking_reminders` gets the same RLS-without-policy and GraphQL-visibility notices as the other server-only tables; neither new function is callable by visitors or members). `bookings_starts_at_idx` (from `20261215235000`) no longer serves the reminder scan.

**Phase 7: Website entitlement, ops, cutover**
- [ ] Custom domains through the Vercel domains API, with verification status shown in the dashboard.
- [ ] Entitlement gating hooks, all still unlocked.
- [ ] Port the onboarding script (Google Places → business plus catalog rows) and the operator pages (leads, businesses overview) to `/ops`.
- [x] Operator console sign-in (done early, 2026-12-12). The shared-secret link (`/api/operator/auth?token=<OPERATOR_MASTER_TOKEN>` and the `operator_auth` cookie) is gone. Operators sign in at `/ops/login` on the marketing host with the dashboard's Supabase email code (`SignInForm`, now in `src/components/dashboard/`), because sessions are cookies per host.
  - Access needs a verified session (`getUser()`) whose confirmed email is in `OPERATOR_EMAILS`. The list is comma-separated and case-insensitive, and an empty list lets nobody in. The pure logic is in `src/lib/operator-access.ts`, with tests; the server gate is `requireOperator()` / `operatorApiError()` in `src/lib/operator-auth.ts`.
  - The console pages moved into the `src/app/(ops)/ops/(console)/` route group. Its layout gates above `loading.tsx`, so a full page load gets a real 307 to `/ops/login?next=<path>` or a 403. The proxy passes the path in the `x-request-path` header (`REQUEST_PATH_HEADER`). Each page and API route still checks for itself, because layouts don't re-run on client navigation.
  - Signed-out API calls get 401. A signed-in user who isn't on the list gets the 403 page (`forbidden.tsx`, with `experimental.authInterrupts` on) and a sign-out button, not the form.
  - `/auth/callback` sends a failed `/ops` link back to `/ops/login`. `signOut()` takes an optional destination.
  - Verified locally against the Supabase stack: signed out → 307 with `next` kept, other user → 403 on pages and API, allow-listed owner → 200 with the shell, signed-out API → 401.
- [ ] Redirect preordy.com, and point the 3 existing client domains at the platform project.
- [x] Team management and operator support access (done early, 2026-12-12; `WEBSITE-MANAGEMENT-AUDIT.md` phase W1). Migration `20261212001000_team_access.sql`:
  - Invites may grant `owner`; one live invite per person (`member_invites_one_live`).
  - `public.business_team()` lists members with emails; `public.accept_member_invite()` (service role only) turns an invite into a membership in one locked step, for the invited email only, never lowering an existing role.
  - `public.business_activity` logs team changes and every operator action; owners and admins can read it.
  - Dashboard: Settings → Team (`team:manage`) with invite, new link, revoke, role change and removal. Invite page at `app.<root>/invite/<token>`, branded with the business. Emails go through the new `src/lib/email/` layout; without `RESEND_API_KEY` the link is shown to copy instead.
  - Role changes and removals go through `public.update_team_member()` (migration `20261212001100_team_member_guard.sql`), which locks the business and re-checks the last owner.
  - Operators get support access to every business (`requireBusinessAccess` returns `ctx.db`); `/ops` Clients rows link to each dashboard.
  - Image uploads now use server-signed URLs (`createMediaUpload`), so they work in support mode too.
  - Verified locally (isolated dev server on the local stack): invite → wrong-account guard → sign in → accept → member listed; operator opens a business it doesn't belong to, edits content, and the activity log records it. 7 DB tests for the team SQL, 2 for signed uploads.
  - Hosted (2026-12-12): migration applied and recorded as `20261212001000`. Vercel has `OPERATOR_EMAILS` (production, and preview for `platform-redesign`) and `RESEND_API_KEY` (send-only; `bookings@inscrivo.com` verified). Operator memberships removed (operators have default access). Arsenal Roofing's owner invited as Owner (expires 2026-12-20); Simply Cheesekake's owner is already a member; Feeling Coffee has no owner yet (no email on file).

- [x] Branded dashboard chrome (2026-12-12; audit W2). The `/[biz]` dashboard wears the business's logo, name (brand font) and colors in its sidebar, mobile bar and switcher; content keeps platform neutrals. Colors come from `src/lib/branding/chrome.ts` (white text ≥ 7:1 on the sidebar, accent ≥ 3:1), exposed as `--chrome-*` tokens; `/ops` keeps the defaults. Tab titles and favicon follow the business; the "Powered by" credit hides with `removeBadge`. Verified locally with a no-logo brand, a very light primary and a 61-character name, on desktop and a 390 px width.
- [x] Trust content editors (2026-12-12; audit W3). Website → Reviews (reviews plus overall ratings), Gallery (multi-upload, captions, reorder, before/after pairs, catalog-photos toggle) and About (highlights, credentials with badge). One `saveSiteSections` action validates image ownership and deletes Storage files nothing uses any more. Needs migration `20261212001200_media_select.sql` on hosted, or deletes do nothing there.
- [x] Business hours and closures (2026-12-13; audit W4). `/[biz]/hours` edits the weekly opening hours (breaks, until-midnight, copy to weekdays) and whole-day closures; the public home and contact pages list upcoming closures. Pure rules in `src/lib/hours/model.ts` feed the availability engine. Needs migration `20261212001300_business_hours.sql` on hosted before the page can save there.
- [x] Service details in the item editor (2026-12-13; audit W5). Overview, included / not included, process steps, options, audience and timeframe, shown on the item's public page; empty details are stored as null.
- [x] SEO foundations (2026-12-13; audit W6). Per-tenant robots.txt and sitemap.xml, LocalBusiness JSON-LD on every tenant page, and Content tab fields for industry, price range, map link, announcement style and share image.

**Operator tasks (not code):**
- [ ] Move `inscrivo.com` DNS to Vercel nameservers for the wildcard.
- [ ] Add `*.inscrivo.com` and `preordy.com` to the project.
- [ ] Configure Supabase Auth: Google, email OTP, and phone OTP with Twilio credentials.
  - Done on 2026-12-12 on the hosted project (shared with the live Preordy app, which signs in with Google only): the sign-in email templates (`supabase/templates/magic_link.html`, for both magic link and confirmation) and `https://app.inscrivo.com/**` added to the redirect allow-list. Pushed with `supabase config push` from a config that declared only those settings, so nothing else changed.
  - Still to do at cutover:
    - Set the OTP length to 6. Hosted sends 8 digits, and the sign-in form only accepts 6.
    - Turn on email sign-ups. They are off on hosted, so new owners can't register.
    - Change the site URL from `https://preordy.com` to the Inscrivo marketing URL.
    - Add `https://*.inscrivo.com/**` to the allow-list when customers sign in on tenant sites (Phase 3).
    - Remove the Preordy callback URLs after cutover.
  - Don't run `supabase config push` with the repo's `config.jsonc`: it declares local values (`site_url` localhost, `otp_length`, `enable_signup` and more) that would overwrite hosted. Push from a config that declares only the settings being changed, and run `supabase config diff` first.
- [ ] Set up Stripe Connect on the platform account.
- [ ] Operator sign-in (code is done; see Phase 7):
  - Add `https://www.inscrivo.com/**` to Supabase Dashboard > Authentication > URL Configuration > Redirect URLs, so the emailed link works on the marketing host. Locally, `http://localhost:3000/**` is already allowed through `supabase/config.jsonc`.
  - Set `OPERATOR_EMAILS` in the Vercel project's Production environment (and Preview if wanted). Until then nobody can open `/ops`.
  - Rotate or delete `OPERATOR_MASTER_TOKEN` in Vercel, since it was exposed in URLs. The code no longer reads it. `OPERATOR_TOKEN` and `DASHBOARD_PASSWORD` in `.env.local` aren't read either.
- [ ] Delete the per-client Vercel projects and the old Preordy Edge Functions after cutover.
- [ ] Archive the Preordy and InscrivoSites repos.

**Deferred:** multiple services per visit (v1 is one service plus add-ons), two-way Google Calendar sync, SMS reminders, loyalty, intake form templates library, ASAP and delivery, billing for plans, and translating tenant catalog content (catalog `name_es` etc.). Pilot bilingual needs: the platform UI is EN/ES from Phase 0, and catalog translations are an early follow-up.

---

## Verification
- `npm run lint`, `npm run typecheck` and `npx vitest run` after every slice. The availability engine and pricing snapshot need unit tests before the UI is built on them.
- Local stack: `supabase start` and `supabase db reset` apply the baseline and new migrations cleanly. Port and run the RLS red-team checks: an anonymous user cannot read customers or bookings, and a member of business A cannot read business B.
- Concurrency: create two simultaneous bookings for the same staff and slot. Exactly one succeeds, because the exclusion constraint rejects the other.
- Browser walkthrough with Claude in Chrome, recorded as GIFs:
  - Onboard "Test Nails", then open `test-nails.localhost:3000` and check that the branding applies.
  - Book a service with an add-on and "any provider", verify by email OTP, and pay a deposit with Stripe test card 4242 (`stripe listen --forward-to localhost:3000/api/stripe/webhook`). Confirm the booking appears in the dashboard calendar and the confirmation email arrives (Inbucket locally).
  - Cancel from `/account`.
  - Run the food preorder flow for a migrated bakery vendor.
- Legacy migration: compare row counts in the legacy schemas with the new tables, and spot-check that the 3 migrated Inscrivo sites render the same content as before.
- Cloud: before applying migrations remotely, run `get_advisors` (security and performance) through the Supabase MCP. After deploying, check Vercel runtime logs and walk through a real `*.inscrivo.com` tenant.
