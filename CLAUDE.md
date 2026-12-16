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
  - Tenant sites: `SiteAlert` (`src/components/site/primitives.tsx`) shows a refused or failed step. A customer's change to their own booking (cancel, move) runs through `useBookingChange` (`src/components/site/booking/useBookingChange.ts`), which recovers from a refusal by one rule, `refusalRecovery` (`src/lib/booking/manage.ts`): a booking that moved on is read again, so the next try carries its new version.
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
- **Email:** build with `renderEmail()` (`src/lib/email/render.ts`, business-branded layout).
  - Emails that must arrive (every booking email) go through the outbox (`src/lib/email/outbox.ts`, the `notification_log` table): a trigger queues the email under its idempotency key and sends it at once. One that fails is retried by the tick with backoff, until it is sent, refused for good, given up (`MAX_EMAIL_ATTEMPTS`), or no longer true.
  - Only sign-in codes and team invites call `sendEmail()` (`src/lib/email/send.ts`) directly, because the person is waiting on screen for them (ESLint enforces it). Without `RESEND_API_KEY`, `sendEmail` hands mail to Mailpit locally, or only logs it.
  - Every provider error is retried: Resend's `validation_error` also covers account problems (an unverified domain) that a fix makes sendable again. `permanent` means only "no email service here" outside production.
- **Secret links:** `generateToken()` / `hashToken()` from `src/lib/tokens.ts`; store only the hash.
- **Customer identity:** a customer is found only by what they proved: their email (`customers.email` is only written from an email sign-in) or a phone verified by SMS (`phone_verified_at`). A phone typed into a form is contact only. `findCustomerByBooker` (`src/lib/booking/customers.ts`) is the only way from a sign-in to a customer; /account and the customer's own changes trust `customer_id` as "this booking is theirs", so never look a customer up by phone or email yourself.
- **Booking links:** `src/lib/booking/links.ts` is the only place that reads or issues a booking's manage token. `bookingIdForToken` opens a booking from the customer's first link (`bookings.manage_token_hash`) or one issued later (`booking_links`); `manageLink` gives a booking's page and pay URLs, issuing a new token when the caller doesn't have one. Never compare `manage_token_hash` yourself.
- **Booking emails:** each kind is a template in `src/lib/booking/email-jobs.ts`, built from the booking as it is when the email goes out, so a retry hours later is still right.
  - Templates read the business whatever its status or plan (`loadBusiness`, `src/lib/businesses/load.ts`): an email about money that moved or a change already made still goes out after a suspension or a plan change.
  - Each template first checks that its email is still true (a status email only while the booking has that status; "placed" only while it's upcoming; a refund email only for a refund that went through), and returns null otherwise.
  - Triggers (`notifyBookingPlaced`, `notifyStatusChange` in `src/lib/booking/notify.ts`; the payment ones in `src/lib/payments/notify.ts`) only queue jobs with their params. Never put a secret in params: the customer's own manage token travels in memory for the first try only, and a retry issues a new link.
  - Language: emails to the customer are written in the language they booked in (`customers.locale`, stored by `upsertCustomer` in `src/lib/booking/customers.ts`, the latest booking's wins), else the business's; emails to the business in its own. The template's context gives both (`customer`, `owner`); no trigger carries a language, so whoever queues an email first (the request, a Stripe webhook, the tick) can't change it.
  - A new email (Phase 6 reminders) is a new template plus a trigger.
  - Facts come from `bookingFacts` (`src/lib/booking/facts.ts`), for every email. What they say about the deposit comes from `emailDeposit` (`src/lib/booking/deposit-facts.ts`), which offers the card by the one card rule (`cardPayable`). It says "paid by card" from the snapshot's `method`, which is `'card'` once paid only when a card paid it (`record_card_payment`); a deposit the business received by hand is written by `depositReceivedByHand` (`status.ts`), never by spreading the old snapshot. Which email a status change sends comes from `statusEmailFor(from, to)` (`src/lib/booking/manage.ts`), whoever made the change: an owner action, or a card payment (its audit entry, `paymentChange`).
- **Booking changes:** a booking's status and price change only through `changeBookingStatus` / `changeBookingPrice` (`src/lib/booking/change.ts`); ESLint forbids calling `transition_booking` / `adjust_booking_price` anywhere else. Every update bumps `bookings.version` (a trigger). A change made on what the caller read passes `expectedVersion`, and the database refuses it (`STALE`, the `changed` error) if anything happened since, such as a card payment landing. A change returns the new version, so another change can chain on it. After every change, open card sessions the booking can no longer take are closed.
- **Owner actions:** what a member may do with a booking comes from `planOwnerAction` / `ownerActionsFor` (`src/lib/booking/manage.ts`, on `managedRow(booking)`), on the server and in the dashboard alike (`useOwnerActions` in `BookingDetail.tsx`). A plan's `permissions` include money: declining or canceling a booking that holds card money also needs `payments:manage`. Dashboard pages pass the member's `role`, and views derive `can` with `hasPermission`. The dashboard sends the `version` it showed with every owner action, and the action refuses with `changed` when the booking moved on.
- **Stripe mode:** Preview (test keys) and production (live keys) share one database, so payment rows of both modes sit side by side. Read them filtered by `livemode` (`stripeMode()` in `src/lib/payments/stripe.ts`), and sum up a booking's card money only with `cardSummary(rows, livemode)`. Business settings have one value for both modes: never change them because of one mode's Stripe state. For example, the card switch (`booking_settings.payments.card`) is the owner's choice, and whether cards work in this mode is `cardDepositsAvailable` (see Card rule). Whether a payment placed a hold or paid a deposit later: `paymentPurpose`, `HOLD_STATUSES` and `PAY_LATER_STATUSES` in `src/lib/payments/owed.ts`, never a list of statuses of your own.
- **Card rule:** what a booking can pay by card right now is `cardPayable(booking, takingCards)` (`owed.ts`), the one rule for the pay page, the manage page, emails (`emailDeposit`), starting a payment (`startDepositCheckout`) and every open session (`sessionPayable`); `owedByCard` is private to `owed.ts`, so nothing can skip it. A booking held for its card deposit finishes paying whatever the switch says now; a deposit owed later is offered only while the business takes cards. `takingCards` comes only from `takesCardDeposits` (`src/lib/payments/deposit.ts`: the switch, the deposits entitlement and the account), read cached by pages and emails (`cardDepositsAvailable`) and fresh by money paths (`cardDepositsAvailableNow`), so a payment never starts or stays open on what a page showed earlier. Saving booking settings (`updateBusiness`) re-checks the business's open sessions at once.
- **Card sessions:** whether an open Checkout session may still be paid is `sessionPayable` (`owed.ts`), and `settleSession` (`src/lib/payments/checkout.ts`) is the one way to bring a session in line with its booking (the tick, starting a payment, the customer letting a hold go). Every booking change closes them afterwards (`closeUnpayableSessions`, run by `src/lib/booking/change.ts`), so a customer still on Stripe's page can't pay what is no longer owed. A session started while the booking changed is checked again once its row knows it, and is expired before its URL is handed out. Closing a session on purpose (`settleSession` with `close`: the customer letting go, a disconnect) ends its hold too (`endHold`) once Stripe can no longer take money on it, whatever state the session row is in; a session Stripe wouldn't expire (no answer) keeps its hold, and the customer's Let go asks them to try again. A card hold lasts the promised minutes plus `REQUEST_MAX_MINUTES` (the function limit) and a grace (`cardHold`, `src/lib/payments/hold.ts`), so the session the submit starts always fits, however slow the request. A booking has at most one open card session (`payments_one_open_card_session_idx`): the payments row is written first, and its id keys the Stripe call. Why returned money came back (`unapplied_reason`) is told to customers only through `returnedKind` (`src/lib/payments/unapplied.ts`). How a card hold ended (ran out, or the customer let it go) is `holdEnd` (`src/lib/booking/status.ts`, from the audit); a booking the business canceled or declined is told by its own page, never as a hold.
- **Card amounts:** what Stripe can charge is `cardChargeable` (`CARD_MIN_CENTS`, `CARD_MAX_CENTS` in `owed.ts`). Both card decisions use it: `depositOptions` when booking, and `cardPayable` after. A deposit Stripe can't charge goes to the manual methods, or the business collects it. Every booking and order submit sends how its page showed the deposit being paid (`shownCollection`: card, manual, later or none), and the server books it only that way: a plan that now differs is refused (`refuseChangedCollection`, `payment_changed`), never booked another way (never sent to Stripe after "the business collects it later", never "collected later" after picking card). The flows then reload their options and send the customer back to the deposit step.
- **Refund results:** read what a refund did only through `refundOutcome` (`src/lib/payments/refunds.ts`): `sent`, `refund_failed` or `refund_too_large`. It is an exhaustive map, so a new result can't be misread as sent. Once Stripe has answered, its answer is the result: failing to record it never fails the refund (the row stays set aside, and the tick records it), and a refusal is `failed` only once recorded, since until then the tick asks again (`recordAnswer`, `src/lib/payments/checkout.ts`).
- **Leaving for another site** (Stripe Checkout, Stripe onboarding) goes only through `leaveFor` (`src/components/ui/leave.ts`), which reloads a page the browser's Back button restores from its cache, so no button stays stuck spinning. ESLint forbids `location.assign` / `replace` / `href =` anywhere else. Card payments use `goToCheckout` (`src/components/site/booking/shared.ts`), built on it, so Back lands on the pay page.
- **Calendar feeds:** `/api/calendar/<token>.ics` (`src/lib/calendar/`: what a feed shows is `feedEvents`, pure and tested; names only, never contact details or notes). Settings → Calendar makes and resets them (`settings:write`); only the token's hash is stored, one live feed per business or staff member.
- **Team:** invites, roles and removal live in `src/lib/team/` (rules in `rules.ts`, tested). Settings → Team is at `/[biz]/settings/team`; invite links open `app.<root>/invite/<token>`.
- **Phones:** the dashboard's nav is a bottom tab bar (`AppShell`'s `bottomNav`; `mobileNavSplit` in `nav.ts` picks the 4 tabs, the rest go in More). Fixed or sticky bottom elements offset by `var(--bottom-nav)` (see `SaveBar`, `Toast`). `Modal` and `BottomSheet` always show an X and close on the browser's Back button (`useCloseOnBack`). Grid columns that hold long text need `grid-cols-1`/`min-w-0`, or the page scrolls sideways on phones.
- **Dashboard nav:** add entries to `DASHBOARD_NAV` in `src/components/dashboard/nav.ts`, with a permission from `src/lib/rbac.ts`, an optional entitlement from `src/lib/entitlements.ts`, and an optional `needs` (`meetsNeed` in `src/lib/booking/offers.ts`) for pages that only apply to businesses offering something (Staff and Booking rules need an appointment service). Guard the page itself the same way, not just the nav.
- **Server actions:**
  - Put them in `src/lib/<domain>/actions.ts` with `'use server'`.
  - Wrap them in `runAction` and validate with zod through `parseInput`.
  - Throw `ActionError(code)` for failures.
  - Check access with `requireBusinessAccess(businessId, permission)`, and read and write through the `ctx.db` it returns (never create your own client in business code).
  - Log notable changes with `recordActivity()` from `src/lib/activity.ts`.
  - After a committed change, money moves first (a refund the owner asked for), then follow-ups (emails, closing payment pages, housekeeping). Follow-ups never fail the action: run them through `followUp` (`src/lib/follow-up.ts`) or helpers that already do (`notifyBookingPlaced`, `notifyStatusChange`, `closeUnpayableSessions`, the payment emails).
  - A Stripe event is retried until it succeeds, so its follow-ups pass `onFailure: 'throw'` (`PaidHooks.onFailure`, set in `src/lib/payments/sync.ts`): failing to queue an email fails the event, and the retry queues what is missing. Sending is the outbox's job; the event doesn't wait for it.
  - Anything an event triggers is decided from current state (a refund that succeeded, an open dispute), not from "first time seen", so a retry still does it.
  - Clients translate error codes through `m.errors[code]`.
  - After a write, call `expireBusiness()` from `src/lib/cache.ts`.
- **Data access:**
  - Use `ctx.db` from `getBusinessContext` / `requireBusinessAccess`: the member's session client (`src/lib/supabase/server.ts`), so RLS applies, or the service role for an operator in support mode. Data helpers take a `Db` (`src/lib/supabase/types.ts`) argument.
  - Use the admin client (`src/lib/supabase/admin.ts`) only for trusted server flows such as onboarding, public booking and webhooks.
  - A read of one row in the payment, booking, email and business code keeps its error: `maybeOne` (`src/lib/supabase/read.ts`) gives null only when there is no row and throws when the read failed, so a database hiccup never looks like "not found" (a released hold, a dropped email, a Stripe event finished as not ours). ESLint enforces it there.
  - Loading a business by id on the server: `loadBookableBusiness` (`src/lib/booking/public.ts`) for pages and the booking flow (null once suspended or without bookings), `loadBusiness` (`src/lib/businesses/load.ts`) for work about what already happened, such as emails and settling payments (any status; throws on a failed read).
  - Public tenant reads are cached with `cachedRead()` from `src/lib/cache.ts` (not `unstable_cache` directly) and tagged per business. It keys entries per deployment, because Vercel's data cache outlives deploys and a new deploy must not read data shaped by older code.
- **Pure logic first:**
  - Availability: `src/lib/availability/`.
  - Pricing and status: `src/lib/booking/`.
  - Time: `src/lib/time.ts` (DST-safe, uses `@date-fns/tz`).
  - Each has Vitest tests next to it, and each needs tests before UI is built on it.
- **Money** is stored in integer cents. Format with `src/lib/money.ts`.
- **Stripe events** only name the object that changed. Routes map them (`paymentEventResource` / `accountEventResource` in `src/lib/payments/events.ts`) and call `processStripeEvent` (`src/lib/payments/webhook-events.ts`: claim, sync, finish with backoff, give up after `MAX_EVENT_ATTEMPTS`). The sync (`syncStripeResource`, `src/lib/payments/sync.ts`) reads the object from Stripe and stores it; never store an event's copy. Rows written from Stripe keep `stripe_synced_at` so an older read can't overwrite a newer one. The tick replays due events the same way. A new kind of Stripe object gets a mapping and a case in the sync.
- **Retries:** `backoffAt` (`src/lib/retry.ts`) for any job that reschedules its own rows. A job pushes a row's next attempt back *before* working on it (or claims it, which does the same), so a row cut short (an error, a crash, a timeout) is behind the others next time and never holds them up.
- **Scheduled work** runs from `/api/cron/tick` (every 5 minutes, `vercel.json` `schedules.tick`, guarded by `CRON_SECRET` through `cronAuthorized` in `src/lib/cron.ts`).
  - Today it runs three steps: payments (`runPaymentTick`), due emails (`deliverDueEmails`) and reminders (`queueDueReminders`, `src/lib/booking/reminder-tick.ts`: what `dueReminder` says is due, keyed per booking, reminder time and start time). Reminders work only on bookings due or changed: `booking_reminders` holds when to look at each booking next (`nextReminderAt`), and database triggers mark a booking again whenever its time, status or confirmation, or its business's reminder times or status, change. Something new a reminder depends on gets a trigger there, not a wider scan.
  - Add new periodic jobs as their own step there, so one failing never stops the others, and keep each step idempotent: runs can repeat or overlap.
  - Every step takes the run's deadline (`tickDeadline`, `src/lib/cron.ts`) and starts no row past it, so the run ends inside the function limit; rows it didn't reach stay due, first in line. The payment tick's own steps run side by side, so a slow one never starves the others.
- **i18n:**
  - Platform copy is in `src/lib/i18n/messages/{en,es}.ts`, which must keep the same keys. Access it with `m` from `useTranslation()`, or `getMessages()` on the server.
  - Marketing copy stays in `src/lib/translations.ts` (`t`).
  - The locale lives in the `inscrivo-locale` cookie.

## Database

Migrations are in `supabase/migrations/`. The local stack runs in Docker through the `supabase` dev dependency.

- Tenant tables have a `business_id` column. Add RLS with `call private.apply_tenant_policies('<table>', '<read_mode>', <editor_writes>)`. The role helpers live in the `private` schema.
- Double booking is prevented by the `bookings_no_overlap` exclusion constraint and by `public.create_booking(jsonb)`, which only `service_role` can execute.
- Capacity (the appointments' daily cap, a pickup window's places) is decided only by `private.place_conflict`, with `private.holds_place` defining a booking that holds its place. Every path that gives a booking a place calls it (create, reopen, a payment after the hold ended). Limits come from the database, never the caller. A new limit or booking type goes there.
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
