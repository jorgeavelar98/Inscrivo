@AGENTS.md

# Inscrivo platform

One Next.js app serves the marketing site, the owner dashboard, the operator console and every tenant website. `PLAN.md` holds the roadmap and phase checklist.

## Hosts and routes

`src/proxy.ts` classifies the host (`src/lib/hosts.ts`) and rewrites the request:

| Host | Rewritten to | Route group |
| --- | --- | --- |
| `inscrivo.com` / `localhost:3000` | unchanged | `src/app/(marketing)`, `src/app/(ops)/ops` |
| `app.<root>` | `/app/*` | `src/app/(dashboard)/app` |
| `<slug>.<root>` or a verified custom domain | `/s/<key>/*` | `src/app/(tenant)/s/[tenant]` |
| `preordy.com` | 301 to the tenant site | n/a |

- `/api/*` and `/auth/*` are never rewritten.
- The prefixes live in `src/lib/routing.ts` (`APP_PREFIX`, `TENANT_PREFIX`). Links inside a host use visible paths (`/website`, not `/app/...`).
- The tenant key is a slug, or a hostname when it contains a dot. Use `getTenantPage(key)` from `src/lib/tenant/page.ts` in tenant pages. It handles 404s and slug-history redirects.
- In development, use `test-nails.localhost:3000` and `app.localhost:3000`.
- `/ops` (the operator console) needs a Supabase session on the marketing host whose confirmed email is in `OPERATOR_EMAILS`. Operators sign in at `/ops/login`. Pages under `src/app/(ops)/ops/(console)` call `requireOperator(path)`, and operator API routes call `operatorApiError()` (through `readOperatorJson`), both from `src/lib/operator-auth.ts`.
- **Support mode:** an operator signed in on the app host can open any business's dashboard (Clients → "Open dashboard"). `getBusinessContext` / `requireBusinessAccess` give them `OPERATOR_ROLE` (`admin`) with `via: 'operator'`; the shell shows a banner, and every operator action is written to `public.business_activity`.

## Conventions

- **Brand and URLs:** never hard-code "Inscrivo", domains or emails. Use `PLATFORM` and `marketingUrl`/`appUrl`/`tenantUrl` from `src/lib/brand.ts`.
- **Styling:** platform UI uses the platform palette (`primary`, `accent`, …). Tenant sites use only tenant tokens (`bg-brand`, `text-site-text`, `bg-site-surface`, `font-heading`, `rounded-site`, …). `brandCssVars()` in `src/lib/branding/css.ts` sets those tokens per business. The dashboard's chrome (sidebar, mobile bar, switcher) uses `bg-chrome`, `text-chrome-fg`, `bg-chrome-accent`, `font-chrome`, …: platform colors by default (`/ops`), and the selected business's brand under `/[biz]` through `dashboardChromeVars()` (`src/lib/branding/chrome.ts`). Content areas keep the platform palette.
- **UI kit:**
  - Shared primitives are in `src/components/ui/`.
  - Dashboard pieces are in `src/components/dashboard/`.
  - Tenant site sections are in `src/components/site/`.
  - Marketing-only components are in `src/components/marketing/`.
  - Reusable dashboard building blocks: `SectionTabs` (sub-page tabs), `useActionRunner` (run an action, toast, refresh), `BusinessMark` (logo or monogram), `RolePicker`, `ImageUpload`.
- **Tap feedback (navigation):** every tap must answer at once. The kit is in `src/components/ui/navigation.tsx`:
  - Links: `NavLink`, never `next/link` (ESLint enforces it). In code, `useNavigation().navigate(href)` instead of `router.push`.
  - A `NavigationScope` owns one area's pending navigation. Links use the nearest scope, so the tapped item shows as current at once (`useCurrentPath()` for nav highlighting), and that scope's `PendingContent` swaps its content for a skeleton until the page arrives.
  - Scopes already exist in `AppShell` (dashboard and `/ops`, with `PageSkeleton`) and `SiteShell` (tenant sites, with `SitePageSkeleton`).
  - A section with tabs wraps its tabs and content in its own scope, with the content in `SectionContent` (`src/components/dashboard/SectionTabs.tsx`). See the Settings, Website and catalog `(lists)` layouts.
  - State in the query string (a tab, filter or date): use `useSearchState` (`src/components/ui/useSearchState.ts`) inside a scope, with the data in a `PendingContent`. See `OrdersView`, and `Tabs variant="chips"` for filter chips.
  - Skeletons: `PageSkeleton` and `ListSkeleton` in `src/components/ui/PageSkeleton.tsx`.
  - Tenant routes must not have a `loading.tsx`. It streams the response early, so a page's `notFound()` and `redirect()` would answer 200. The client-side scope covers them instead.
- **Action buttons:** `run(action, { key })` from `useActionRunner` returns `running`. Give the button that started it `loading={running === key}` (a spinner), and its siblings `disabled={pending}`.
- **Uploads:** `ImageUpload` asks `createMediaUpload` (`src/lib/media/actions.ts`) for a signed URL, then uploads from the browser. Allowed folders and their permissions are `MEDIA_FOLDERS` in `src/lib/media/paths.ts`.
- **Email:** build with `renderEmail()` (`src/lib/email/render.ts`, business-branded layout) and send with `sendEmail()` (`src/lib/email/send.ts`, best effort, logs instead of sending without `RESEND_API_KEY`).
- **Secret links:** `generateToken()` / `hashToken()` from `src/lib/tokens.ts`; store only the hash.
- **Team:** invites, roles and removal live in `src/lib/team/` (rules in `rules.ts`, tested). Settings → Team is at `/[biz]/settings/team`; invite links open `app.<root>/invite/<token>`.
- **Phones:** the dashboard's nav is a bottom tab bar (`AppShell`'s `bottomNav`; `mobileNavSplit` in `nav.ts` picks the 4 tabs, the rest go in More). Fixed or sticky bottom elements offset by `var(--bottom-nav)` (see `SaveBar`, `Toast`). `Modal` and `BottomSheet` always show an X and close on the browser's Back button (`useCloseOnBack`). Grid columns that hold long text need `grid-cols-1`/`min-w-0`, or the page scrolls sideways on phones.
- **Dashboard nav:** add entries to `DASHBOARD_NAV` in `src/components/dashboard/nav.ts`, with a permission from `src/lib/rbac.ts`, an optional entitlement from `src/lib/entitlements.ts`, and an optional `needs` (`meetsNeed` in `src/lib/booking/offers.ts`) for pages that only apply to businesses offering something (Staff and Booking rules need an appointment service). Guard the page itself the same way, not just the nav.
- **Server actions:**
  - Put them in `src/lib/<domain>/actions.ts` with `'use server'`.
  - Wrap them in `runAction` and validate with zod through `parseInput`.
  - Throw `ActionError(code)` for failures.
  - Check access with `requireBusinessAccess(businessId, permission)`, and read and write through the `ctx.db` it returns (never create your own client in business code).
  - Log notable changes with `recordActivity()` from `src/lib/activity.ts`.
  - Clients translate error codes through `m.errors[code]`.
  - After a write, call `expireBusiness()` from `src/lib/cache.ts`.
- **Data access:**
  - Use `ctx.db` from `getBusinessContext` / `requireBusinessAccess`: the member's session client (`src/lib/supabase/server.ts`), so RLS applies, or the service role for an operator in support mode. Data helpers take a `Db` (`src/lib/supabase/types.ts`) argument.
  - Use the admin client (`src/lib/supabase/admin.ts`) only for trusted server flows such as onboarding, public booking and webhooks.
  - Public tenant reads are cached with `cachedRead()` from `src/lib/cache.ts` (not `unstable_cache` directly) and tagged per business. It keys entries per deployment, because Vercel's data cache outlives deploys and a new deploy must not read data shaped by older code.
- **Pure logic first:**
  - Availability: `src/lib/availability/`.
  - Pricing and status: `src/lib/booking/`.
  - Time: `src/lib/time.ts` (DST-safe, uses `@date-fns/tz`).
  - Each has Vitest tests next to it, and each needs tests before UI is built on it.
- **Money** is stored in integer cents. Format with `src/lib/money.ts`.
- **i18n:**
  - Platform copy is in `src/lib/i18n/messages/{en,es}.ts`, which must keep the same keys. Access it with `m` from `useTranslation()`, or `getMessages()` on the server.
  - Marketing copy stays in `src/lib/translations.ts` (`t`).
  - The locale lives in the `inscrivo-locale` cookie.

## Database

Migrations are in `supabase/migrations/`. The local stack runs in Docker through the `supabase` dev dependency.

- Tenant tables have a `business_id` column. Add RLS with `call private.apply_tenant_policies('<table>', '<read_mode>', <editor_writes>)`. The role helpers live in the `private` schema.
- Double booking is prevented by the `bookings_no_overlap` exclusion constraint and by `public.create_booking(jsonb)`, which only `service_role` can execute.
- Legacy Preordy and Inscrivo tables move to the `legacy_preordy` and `legacy_inscrivo` schemas (migration `20261212000001`). The operator tables (`inscrivo.leads`, `inscrivo.stripe_events`) stay in `inscrivo`.
- After a schema change, run `npm run db:types` to regenerate `src/lib/db/types.ts`.
- **Never** apply migrations or run writes against the hosted project without the user's approval.

## Scripts

- `npm run dev`
- `npm run lint`
- `npm run typecheck`: `next typegen` plus `tsc`.
- `npm test`: Vitest unit tests.
- `npm run test:db`
- `npm run test:e2e`: Playwright on 360px and 390px phones and desktop, with the installed Chrome. Needs the local stack with seed data; reuses a running `npm run dev`.
- `npm run db:start`
- `npm run db:reset`: runs the migrations and `supabase/seed.sql`, which creates `owner@example.com` and the `test-nails` business. Sign-in codes show up in Mailpit at http://127.0.0.1:54324.
- `npm run db:types`

Run lint, typecheck and tests after every change.
