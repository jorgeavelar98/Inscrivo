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
7. **Pay deposit.** Stripe Payment Element on the business's connected account. The slot is held for N minutes (`awaiting_payment`), and a countdown is shown. Manual methods show instructions instead, and the business marks payment received.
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
- [ ] Stripe Connect onboarding (account links), deposits on the connected account, holds with expiry, and the `/api/stripe/webhook` handler (idempotent, using `inscrivo.stripe_events`).
- [ ] Manual-method marking, and refunds of deposits on cancel within policy.

**Phase 6: Customer accounts, reminders, calendar sync**
- [ ] `/account`, and cancel or reschedule rules.
- [ ] Reminder emails through a Vercel Schedule (every 15 minutes) that scans upcoming bookings and writes `notification_log`. The same job expires stale holds.
- [ ] ICS feeds at `/api/calendar/<token>.ics` per business or staff member.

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
