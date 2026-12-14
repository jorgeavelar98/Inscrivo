# Website management audit

Date: 2026-12-12. Branch `platform-redesign`. Read-only audit; this file is the only change.

## TL;DR

- All 3 live sites already run on the new renderer (same deployment). Their content was migrated well, but **most of what the sites show cannot be edited anywhere in the UI**. Reviews, gallery, hours, "why choose us", licenses and service details need DB edits today.
- **Nobody can manage the migrated sites from the UI right now.** The owners have no accounts and there's no invite UI. Operators have no way into a business (the old `?op=` token is gone and nothing replaced it).
- Owners can edit today: name, tagline, description, story, founded year, contact, address, social links, announcement text, SEO title and description, logo, hero image, colors, fonts, button style, and the catalog.
- The dashboard is branded as Inscrivo everywhere. The old dashboard showed the business's logo, name and color and never mentioned the platform.
- Recommendation: do phases W1–W5 (about 2 weeks) **before Phase 3**. W6–W8 can wait.

Legend: ✅ yes · ◐ partial · ❌ no · — not applicable. Sites: **SC** Simply Cheesekake, **FC** Feeling Coffee, **AR** Arsenal Roofing.
"Operators" means us. Today an operator can edit a business only if they're a member of it; `/ops` has no editors. So the operator column is ❌ unless noted.

## 1. Gap matrix

| # | Site element | On live sites | Owner today | Operator today | Old admin | Severity |
|---|---|---|---|---|---|---|
| 1 | **Dashboard access for owners** (invite, accept, team) | — | ❌ no invite UI; migrated owners have no account | ❌ | ✅ magic link to `owner_emails` | **Blocker** |
| 2 | **Operator access to a business** ("open as support") | — | — | ❌ | ✅ `?op=` token | **Blocker** |
| 3 | Reviews / testimonials | SC 5, FC 3 (all shown as "Other"), AR 4 | ❌ | ❌ | ✅ | **Blocker** |
| 4 | Gallery photos (upload, delete, order, captions) | SC 17, FC 14, AR 16 | ❌ | ❌ | ✅ | **Blocker** |
| 5 | Opening hours | all 3 | ❌ (`schedules` rows, no editor) | ❌ | ✅ | **Blocker** |
| 6 | Service details (overview, options, included, process, audience, timeframe) | AR, every service | ❌ (rendered, but `ItemEditor` has no fields for them) | ❌ | ✅ | **Blocker** for AR |
| 7 | Highlights ("Why choose us") | AR 4 | ❌ | ❌ | ✅ | Important |
| 8 | Credentials / licenses | AR 4 | ❌ | ❌ | ✅ | Important |
| 9 | robots.txt and sitemap.xml | 404 on all 3 (SC is on its custom domain) | — | — | ✅ (`app/robots.ts`, `app/sitemap.ts`) | Important (SEO regression) |
| 10 | Structured data (JSON-LD LocalBusiness, rating) | ❌ none | — | — | ✅ | Important |
| 11 | Aggregate ratings (Google ★ and count) | migrated, not rendered | ❌ | ❌ | ✅ (JSON-LD) | Important |
| 12 | Hero buttons / main CTA | hard-coded "Call us" + "Contact" | ❌ | ❌ | ◐ (derived from ordering and quote links) | Important (Phase 3 changes it anyway) |
| 13 | Before/after photos | migrated, **not rendered** (but counted by `hasGalleryPage`, a bug) | ❌ | ❌ | ✅ | Important for contractors |
| 14 | Plan, entitlements, "Powered by" badge | badge on all 3 | ❌ | ❌ (DB only) | ◐ (billing tab) | Important |
| 15 | Business status (draft, active, suspended) | — | ❌ | ❌ (DB only) | — | Important |
| 16 | Subdomain rename | — | ❌ (slug history exists) | ❌ | — | Important |
| 17 | Custom domain | SC on `simplycheesekake.com` | ❌ | ❌ | ◐ (operator, by hand in Vercel) | Important (Phase 7) |
| 18 | Quote request form / "free quotes" | AR's CTA goes to the `/book` placeholder; `/quote` 404s | ❌ | ❌ | ✅ (not migrated) | Important (Phase 3 `quote_request`) |
| 19 | Ordering links (DoorDash, UberEats, Toast, order online) | none live | ❌ | ❌ | ✅ (migrated only as the "website" fallback) | Nice to have |
| 20 | Service area list and map | migrated, not rendered | ❌ | ❌ | ✅ (map file was skipped) | Nice to have (important if AR wants it back) |
| 21 | Logo, hero image, colors, fonts, button style | all 3 | ✅ | ❌ | ✅ | OK |
| 22 | Name, tagline, description, story, founded year | all 3 | ✅ | ❌ | ✅ | OK |
| 23 | Phone, email, address | all 3 | ✅ | ❌ | ✅ | OK |
| 24 | Social links | all 3 | ✅ (7 platforms; Linktree folded into "website") | ❌ | ✅ | OK |
| 25 | Catalog: items, categories, photos, featured, prices | all 3 | ✅ | ❌ | ✅ | OK |
| 26 | SEO title and description | all 3 | ✅ | ❌ | ✅ | OK |
| 27 | Social share image (og:image) | falls back to the hero | ❌ (field exists) | ❌ | ❌ | Nice to have |
| 28 | Favicon | taken from the logo | ◐ (via logo only) | ❌ | ◐ | Nice to have |
| 29 | Announcement bar | none live | ◐ (text only; tone not editable) | ❌ | ✅ | Nice to have |
| 30 | Map embed URL | iframe rendered from the address | ❌ (field exists) | ❌ | ✅ | Nice to have |
| 31 | Price range, industry or cuisine | migrated, not shown | ❌ (set only at onboarding) | ❌ | ✅ | Nice to have (feeds JSON-LD) |
| 32 | "Gallery borrows catalog photos" toggle | on for all 3 | ❌ | ❌ | ✅ | Nice to have (goes with #4) |
| 33 | Videos | — | ❌ | ❌ | ✅ (not migrated) | Nice to have |
| 34 | Brands & materials | — | ❌ | ❌ | ✅ (not migrated) | Nice to have |
| 35 | Navigation (hide, rename, reorder, external links) | automatic | ❌ | ❌ | ❌ | Nice to have |
| 36 | Preview before publishing | — | ◐ (brand preview only; content saves straight to live) | ❌ | ✅ (phone preview plus staged Save) | Nice to have |
| 37 | Legal pages (privacy, terms) | none | ❌ | ❌ | ❌ | Nice to have now; needed once booking collects personal data |
| 38 | Spanish site content | none (SC says "Se habla español" in its copy) | ❌ | ❌ | ❌ | Deferred in PLAN |
| 39 | Contact form | none | ❌ | ❌ | ❌ | Nice to have |
| 40 | QR code for the site | — | ❌ | ❌ | ❌ | Nice to have (in PLAN) |

**Migrated but not editable:** reviews, ratings, gallery, before/after, highlights, credentials, service area, price range, map embed URL, og:image, hours and service details.
**Not migrated at all:** videos, brands & materials, quote-form settings, ordering links (except as the website fallback) and the service-area map.

Small bugs found along the way:
- The `BrandPreview` sample card always says "Gel manicure · 60 min · $45", even for a bakery or a roofer.
- `hasGalleryPage` counts before/after pairs, but `/gallery` never renders them, so the gallery can show up empty.
- `/book` ignores `?item=`.
- `src/app/api/contact/route.ts` hard-codes "Inscrivo" in its email HTML (marketing route; breaks the brand rule).

## 2. Branding of the management UX

**Facts**
- `AppShell` (shared by the dashboard and `/ops`) draws the `Wordmark` in the sidebar and the mobile bar, and uses `bg-primary` (platform forest `#14241c`) with gold `accent` glows. The subtitle is "Dashboard".
- The `BusinessSwitcher` monogram uses the platform `bg-accent`. Tab titles use `%s | ${PLATFORM.name}` (`app/layout.tsx`).
- Login, onboarding and `OpsGate` also show the Wordmark. That's correct, because no business is selected there.
- A business has `brand.logo`, `brand.palette` (primary, secondary, background, surface, text, muted, border), `brand.mode`, `brand.fonts` (heading, body, brand) and `buttonStyle`. Missing or invalid data falls back to the vertical's preset (`parseBrand`), so a palette always exists. A logo may not.
- `brandCssVars()` maps the brand to `--brand`, `--site-*` and `--site-font-*` and computes `--brand-contrast` with `readableOn()` (WCAG luminance). It only sets variables, so it is safe to scope.
- Platform tokens are `@theme inline` variables, so they can be overridden on any subtree.
- The old InscrivoSites dashboard showed the business logo (or a color tile plus the name), "Owner dashboard" and the business's primary color on the active nav item, with no platform branding.

**Options**

| Option | Verdict |
|---|---|
| A. Only the Website section is branded | ❌ The identity flips while navigating, which feels broken. |
| **B. The whole dashboard while a business is selected (`/[biz]/*`): chrome only** | ✅ **Recommended.** One consistent "your product" feel. The content area keeps platform neutrals and the status and danger colors, so forms stay readable whatever the brand. |
| C. Re-theme everything, including buttons and inputs | ❌ Contrast and status-color clashes; too many brands to QA. |

**Sketch of B**
- New pure `src/lib/branding/chrome.ts` (`dashboardChromeVars(brand)`), tested:
  - Sidebar background: the brand primary, darkened until white text reaches ≥ 7:1. For `mode: 'dark'` brands, use `palette.background` if it passes.
  - Accent: `primary`, else `secondary`, else white, whichever first reaches ≥ 3:1 on the sidebar background. `accentFg = readableOn(accent)`.
- `globals.css`: new `--chrome-bg/-fg/-accent/-accent-fg` tokens that default to the platform values. `AppShell` and `BusinessSwitcher` use `bg-chrome` and friends instead of `bg-primary`/`accent`. `/ops` keeps the defaults.
- `DashboardShell` sets the vars and shows the logo on a white rounded tile (`object-contain`, max height 40 px; works for dark-on-transparent logos). With no logo, it shows a monogram tile plus the name in `--site-font-brand`.
- Long names: `line-clamp-2 break-words` with a `title` attribute in the sidebar, and `truncate` in the mobile bar and switcher.
- The switcher shows each business's logo or monogram.
- The sidebar footer gets a small "{m.common.poweredBy} {PLATFORM.name}" link to `marketingUrl()`. Login, onboarding and `/ops` stay platform-branded.
- `[biz]/layout.tsx` gets `generateMetadata` with the title template `%s · {business.name}` and the business logo as favicon.
- Fix `BrandPreview` to show the business's first featured catalog item, falling back to a sample per vertical.
- Add a short CLAUDE.md note: "Dashboard chrome uses `--chrome-*`, derived from the selected business's brand."

## 3. Phased plan (ordered by impact; approve one at a time)

Every phase follows the conventions:
- Actions go in `src/lib/<domain>/actions.ts`, wrapped in `runAction`, validated with `parseInput`, and guarded by `requireBusinessAccess`.
- Writes go through the session client and RLS.
- Every write calls `expireBusiness(id, addresses)`.
- New strings go in `en.ts` and `es.ts` with the same keys.
- Pure logic comes first, with Vitest.
- Each slice ends with lint, typecheck and tests.

Sizes: S ≤ 1 day · M 2–3 days · L 4+ days.

### W1. Access: owner invites and operator support access (Blocker) — before Phase 3 — M/L — ✅ built 2026-12-12 (see PLAN.md, Phase 7)

As built: operators are recognized from `OPERATOR_EMAILS` (one source of truth) and work through the service-role client returned as `ctx.db`, with every action logged. No operators table was added.
- **Data:**
  - `member_invites` already exists.
  - New migration: `inscrivo.operators(user_id pk, email, added_at)`, plus `private.is_platform_operator()`. Fold it into `private.is_business_member` and `is_business_editor`, so RLS lets operators read and write every business.
  - `public.business_audit(business_id, actor_id, via_operator bool, action, at)` to log operator writes.
- **UI:**
  - Dashboard: `/[biz]/settings/team` with a member list, invite by email and role, revoke, and change role. Add it to `DASHBOARD_NAV` with `team:manage`.
  - Accept page at `app.<root>/invite/<token>`.
  - Ops: an "Open dashboard" button on Clients rows.
  - Dashboard: a "Support mode, viewing as operator" banner when the viewer is an operator but not a member.
- **Actions:**
  - `src/lib/team/actions.ts`: `inviteMember`, `revokeInvite`, `acceptInvite`, `updateMemberRole`, `removeMember`. Tokens are SHA-256 hashed and expire.
  - The invite email goes through Resend from `PLATFORM.email.from`, carrying the business's name and logo.
  - `requireBusinessAccess` treats an operator as `admin`, which excludes `business:delete`.
- **Cache:** no public data changes.
- **i18n:** `team.*` (~25 keys), `invite.*` (~10), `support.banner`.
- **Tests:**
  - Pure: invite token, expiry and role rules (`src/lib/team/model.ts`).
  - DB: an operator can update business B, a non-operator can't, and an accepted invite creates a membership.
- **Hosted:** sending invites to the 3 migrated owners and adding operators are hosted writes, so I ask before doing either.

### W2. Branded dashboard chrome — before Phase 3 — S/M — ✅ built 2026-12-12

As built: `src/lib/branding/chrome.ts` (`dashboardChrome`, `dashboardChromeVars`, tested on every preset) feeds `--chrome-*` tokens; `AppShell` uses them, so `/ops` keeps the platform colors. The business switcher *is* the sidebar header (logo or monogram plus name in the brand font, two lines max; one line in the mobile bar), and lists each business with its own mark. Tabs read the business name (`%s · <name>` for pages that set a title) with the logo as favicon. "Powered by" sits under the sidebar footer and hides with `removeBadge`. `BrandPreview` shows the first featured item, or a per-vertical sample. Operator invites now reply to `PLATFORM.email.support`.
- **Data:** none.
- **UI and logic:** section 2, sketch B.
- **i18n:** `nav.ownerDashboard` (replaces the subtitle) and `common.poweredBy` (already exists).
- **Tests:** `chrome.test.ts`: light-yellow and white primaries, dark mode, already-dark primaries, and the accent fallback chain. Check 3 brands in the browser (no logo, very light color, 60-character name).

### W3. Trust content editors: reviews, gallery, highlights, credentials (Blocker) — before Phase 3 — L — ✅ built 2026-12-12

As built: Website gets Reviews, Gallery and About tabs, each a `SectionsForm` over one generic `ListEditor` (`src/components/dashboard/ListEditor.tsx`: move buttons, remove, max count, list or grid). `saveSiteSections({ businessId, values })` takes any subset of the section keys (`siteSectionsSchema`, no defaults so unsent keys stay untouched), refuses image paths outside `<businessId>/` unless already stored, and after saving deletes own-folder files nothing references any more (site, brand, catalog, staff), best effort. `saveBrand` cleans up replaced logo and hero the same way. Deleting needed a Storage SELECT policy for editors (migration `20261212001200_media_select.sql`; without it `remove()` silently did nothing). Public site: rating badges above Reviews, review date and "Read on …" link, and a `BeforeAfter` section on `/gallery`; `hasGalleryPage` counts only complete pairs. Gallery uploads go up in parallel (`useMediaUpload`).
- **Data:** none. The fields already exist in `site` (zod `siteSchema`).
- **UI:** new Website tabs:
  - **Reviews:** a list editor for author, ★, text, source and link, plus a ratings block (platform, ★, count, URL).
  - **Gallery:** multi-upload, drag or move-button reorder, captions, delete, the "include catalog photos" toggle, and before/after pairs. The ported `BeforeAfter` renderer goes into `/gallery`.
  - **About:** highlights and credentials (with a badge image).
  - One reusable `ListEditor` component (dashboard kit), reusing the `MoveButtons` and `ImageUpload` primitives.
- **Actions:** `saveSiteSection({ businessId, section, value })` in `src/lib/site/actions.ts`. It validates with `siteSchema.shape[section]`, checks every image path starts with `<businessId>/`, merges into `site`, and deletes replaced Storage files (fixes a known gap). Permission: `website:write`.
- **Render:** show ratings (★ badge) in Reviews, and before/after in the gallery.
- **Cache:** `expireBusiness`, as `updateBusiness` already does.
- **i18n:** `website.reviews*`, `gallery*`, `highlights*`, `credentials*` (~45 keys).
- **Tests:**
  - Pure `src/lib/site/sections.ts`: merge, reorder, path ownership and image diff for deletion.
  - Fix `hasGalleryPage` and test it.

### W4. Business hours and closures (Blocker) — first slice of Phase 3 — M — ✅ built 2026-12-13

As built: `/[biz]/hours` (nav entry gated by `hours:write`) has a weekly editor (open/closed per day, up to 4 ranges, "Copy to Mon–Fri", live validation that blocks Save) and a closures list (whole days, first and last inclusive, optional note shown publicly). Rules live in `src/lib/hours/model.ts`: ranges in order, no overlaps (touching is fine), closing at 00:00 means midnight and is stored as `24:00`, overnight ranges are refused; closures convert to `time_off` instants in the business timezone and back (DST-safe). `save_business_hours(p_business_id, p_rows)` (migration `20261212001300_business_hours.sql`, security invoker) swaps the business's own rows in one transaction and leaves staff schedules alone. The public Hours section (home and contact) lists the next 3 closures through the cached `getUpcomingClosures`.
- **Data:** none. `schedules` (where `staff_id` is null) and `time_off` already exist.
- **UI:** `/[biz]/hours`: per-day open and closed, several ranges per day (breaks), "copy to all weekdays", and holidays and closures. Nav entry with `hours:write`. The contact page and home page show upcoming closures.
- **Actions:** `src/lib/hours/actions.ts`: `saveBusinessHours` (replaces that business's non-staff rows in one RPC, `security invoker`) and `addClosure` / `removeClosure`.
- **Cache:** `getBusinessHours` is already tagged per business, so `expireBusiness` covers it.
- **i18n:** `hours.*` (~20 keys).
- **Tests:** pure `src/lib/hours/model.ts`: overlap and ordering validation, midnight edge, normalization to `WeeklyHoursRow`. This feeds the availability engine, so it must land before booking.

### W5. Service details in the item editor (Blocker for AR) — before Phase 3 — S — ✅ built 2026-12-13

As built: `ItemEditor` has a Details section (overview, what's included, not included, how it works, options, who it's for, timeframe). Lists are one entry per line. It starts open for services and appointment items, and behind an "Add details" button otherwise. `normalizeDetails` (`src/lib/catalog/model.ts`, tested) trims text, drops blank lines and stores `null` when nothing is left. No new data or actions: `saveItem` already carried `details`.
- **Data:** none (`catalog_items.details`, `serviceDetailsSchema`).
- **UI:** a "Details" step in `ItemEditor`: overview, options, included, not included, process steps, audience and timeframe. Shown for `kind = service`, and collapsed for food.
- **Actions:** extend the existing catalog item save. It already validates `details`.
- **i18n:** `catalog.details*` (~12 keys).
- **Tests:** extend `catalog/model.test.ts` so empty lists turn into null details.

### W6. SEO foundations — before Phase 3 (SC is live on its own domain) — S/M — ✅ built 2026-12-13

As built: tenant `/robots.txt` and `/sitemap.xml` are route handlers in `(tenant)/s/[tenant]/` (a `robots.ts` metadata file only works at the app root; the proxy already rewrote both paths). They use the canonical origin (verified custom domain first), 301 renamed slugs and 404 unknown hosts. Drafts and suspended sites get `Disallow: /`. The sitemap lists the nav's pages plus publicly listed items (hidden, inactive and archived stay out), from the cached catalog. The tenant layout renders LocalBusiness JSON-LD, with the subtype picked from the free-text industry (RoofingContractor, Bakery, NailSalon, …) or else the vertical, plus address, phone, hours, price range, the rating with the most reviews and `sameAs`. It is escaped per the Next JSON-LD guide. Builders are pure and tested (`src/lib/site/structured-data.ts`, `sitemap.ts`). Content tab additions: industry, price range, map link (Google Maps embeds only, also checked at render), announcement style, and a share image (own-folder check; the replaced one is deleted).
- **Data:** none.
- **Tenant:** `robots.ts` and `sitemap.ts` under `(tenant)/s/[tenant]` (read the Next 16 metadata-files docs first), listing home, catalog, items, about, gallery and contact. Hidden items stay out of the sitemap. Also LocalBusiness or Bakery/RoofingContractor JSON-LD in the layout: name, address, phone, hours, priceRange, aggregate rating and `sameAs` social links.
- **UI:** SEO tab additions: share image picker (`seo.ogImage`), price range, industry, map embed URL, announcement tone.
- **Cache:** the sitemap reads the cached catalog and business.
- **i18n:** ~8 keys.
- **Tests:** pure `src/lib/site/structured-data.ts` and `sitemap.ts` builders.

### W7. Hero and CTA, links, preview — with Phase 3 — M — ✅ built 2026-12-13

As built: `siteSchema` has `hero`, `cta`, `orderLinks` and `linktree` (a social platform). `getPrimaryAction(business, m, { bookable })` in `src/lib/site/nav.ts` is data-driven:
- Automatic: `/book` only with the booking entitlement and at least one publicly listed, active appointment item that an active provider offers; else call (with a phone), else contact.
- Explicit `book` with nothing bookable, `call` without a phone, and `link` without a URL fall back to automatic. A custom label replaces the default label.
- Every branch is tested.

Website → Home (the first tab) edits the headline, subheading, main button and order links, with the live phone preview showing unsaved edits; "Preview site" sits in the Website header and opens the tenant in a new tab. Hero and order links render with tenant tokens only. Checked in the browser on test-nails: draft preview, save, link CTA on the live site, back to automatic. lemon-bakery and long-name-roofing (no bookable items) still show Contact.
- **Data:** in the `site` jsonb (a zod change, no migration):
  - `hero { headline, subheading }`
  - `cta { kind: 'book' | 'call' | 'contact' | 'link', url?, label? }`
  - `orderLinks` (DoorDash, UberEats, Toast, order online)
  - `social.linktree`
- **UI:** a Home tab with a hero preview; "Preview site" opens the tenant in a new tab.
- **Logic:** `getPrimaryAction` becomes data-driven and defaults to `/book` once Phase 3 ships. That is why this phase rides with Phase 3.
- **Tests:** `getPrimaryAction` cases.

### W8. Operator business admin — after Phase 3 (before cutover, Phase 7) — M
- **Ops UI:** a business detail page at `/ops/clients/[slug]`: status (draft, active, suspended), plan and entitlement overrides (badge removal), slug rename (writes `business_slug_history`), and the audit log from W1. Domains come in Phase 7.
- **Actions:** ops API routes through `readOperatorJson`; slug rename expires the old and new tenant keys.
- **Tests:** pure slug-rename validation (reserved slugs, history collisions).

### Later (nice to have, not before Phase 3)
Videos, brands & materials, service area list and map, nav customization, legal page templates (needed with booking PII), staged publish with drafts, Spanish content (`*_es`), QR code and a contact form.

## 4. Open questions

Answered 2026-12-12: 1 → option B; 2 → automatic, with banner and activity log (built in W1); 3 → yes, `removeBadge` hides the dashboard credit too; 4 → manual entry only; 5 → drop for now; 6 → keep live saves; 7 → done in W1 (see PLAN.md).

1. Branding scope: is option B (the whole dashboard's chrome while a business is selected) right, rather than the Website section only?
2. Operator access: should operators automatically get edit access to every business (audited, with a banner)? Or only to businesses whose owner grants it?
3. On plans with `removeBadge`, should the dashboard's "Powered by Inscrivo" credit also disappear (full white-label)?
4. Reviews: manual entry only, or also import from Google Places? Import needs an API key, and Google's display terms apply.
5. Lost content: restore videos, brands & materials, ordering links and the quote-form settings, or drop them? None of the 3 live sites uses them today.
6. Saving: keep "save goes live immediately", or bring back the old staged "Save changes" with a preview?
7. When W1 lands: may I invite the 3 migrated owners and add operator rows on hosted Supabase? Both are hosted writes.
