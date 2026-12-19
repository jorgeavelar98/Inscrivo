# Phase 8 runbook: live Stripe steps

Every step here changes something live (Stripe, Vercel or the hosted database). Claude does not run any of them on its own: you approve each step, then either you do it or you tell Claude to. Do them in order and finish each check before the next step. Never paste keys or secrets into chat; add them in Vercel yourself.

Names used below: `PLATFORM` = the live Stripe account. "Production" = the Vercel Production environment of the `inscrivo` project.

## Part A: card deposits live (slice 0)

### A1. Connect platform profile and branding
- **Do:** In the Stripe dashboard (live mode), finish the Connect platform profile and branding (name, icon, colors, support details). Connected businesses see this on onboarding.
- **Check:** Settings → Connect shows no "complete your profile" task.
- **Undo:** Nothing to undo; settings can be edited again.

### A2. Live webhook: Connect payment events
- **Do:** Add an endpoint `https://inscrivo.com/api/stripe/webhook` that listens to events **on connected accounts**, with exactly the events in `PAYMENT_EVENT_TYPES` (`src/lib/payments/events.ts`): `checkout.session.completed`, `.async_payment_succeeded`, `.async_payment_failed`, `.expired`, `charge.refunded`, `charge.refund.updated`, `charge.dispute.created`, `.updated`, `.closed`. Copy its signing secret (you will use it in A4).
- **Check:** The endpoint shows "Connect" scope and those events. After A4, Stripe's "Send test webhook" gets a 200 (not 400/503).
- **Undo:** Disable or delete the endpoint. Stripe keeps undelivered events for retry, so re-enabling replays them.

### A3. Live event destination: account events (v2, thin)
- **Do:** Create an event destination for **thin** v2 events on connected accounts, to `https://inscrivo.com/api/stripe/accounts`, with `ACCOUNT_EVENT_TYPES` (`v2.core.account.updated`, `.closed`, `[requirements].updated`, `[configuration.merchant].updated`, `[configuration.merchant].capability_status_updated`). Copy its signing secret.
- **Check:** Destination lists those event types. After A4, a test delivery answers 200.
- **Undo:** Disable or delete the destination.

### A4. Production env vars, then redeploy
- **Do:** In Vercel → Project → Settings → Environment Variables → **Production only**, add `STRIPE_SECRET_KEY` (the live secret key), `STRIPE_CONNECT_WEBHOOK_SECRET` (A2) and `STRIPE_ACCOUNT_EVENTS_SECRET` (A3). Do not add them to Preview or Development (the code refuses live keys outside production anyway, `src/lib/payments/mode.ts`). Redeploy production.
- **Check:** After the deploy, `POST` to each endpoint without a signature answers `400 missing signature` (503 means the secret is missing). Vercel runtime logs show no `StripeModeError`.
- **Undo:** Remove the three variables and redeploy: card deposits turn off everywhere (`getStripe()` returns null).

### A5. One real payment and refund
- **Do:** Pick one connected business whose Stripe account can charge cards (Payments page shows it connected). Make a small real deposit booking (the smallest amount Stripe allows, `CARD_MIN_CENTS` in `owed.ts`) with a real card, then refund it from the dashboard (Payments → History or the booking).
- **Check:** The booking confirms; Payments → History shows the deposit, then the refund `sent`; the Stripe dashboard shows the charge on the business's connected account and the refund; the events show as processed in `inscrivo.stripe_events` (`processed_at` set, `livemode = true`).
- **Undo:** The refund returns the money (Stripe's processing fee on the charge is not returned). Turn the business's card switch off in Settings → Booking rules to stop offering cards.

## Part B: moving off v1 (slice 7)
Do this only after Phase 8 works live for at least one paying business and the old subscribers (none today) are accounted for.

### B1. Lookup keys on the live prices
- **Do:** Set lookup keys on the live Basic and Standard prices (monthly and setup): `inscrivo_basic_monthly`, `inscrivo_basic_setup`, `inscrivo_standard_monthly`, `inscrivo_standard_setup` (the names the code reads, `src/lib/billing/plans.ts`). Pro: created 2026-12-18 ($1,199 setup and $199/month, products "Website Setup — Pro" and "Website Hosting — Pro", keys `inscrivo_pro_setup` and `inscrivo_pro_monthly`).
- **Check:** Prices list filtered by `lookup_keys` returns exactly one active price per key.
- **Undo:** Clear the lookup key (Stripe lets you transfer or remove a key).

### B2. Live Customer Portal configuration (no cancel)
- **Do:** Create a dedicated portal configuration in live mode with cancel **off**, payment-method update and invoice history on, and metadata `inscrivo=billing`. Leave the account's default configuration alone.
- **Check:** Creating a portal session for a test customer with that configuration shows no cancel option.
- **Undo:** Deactivate the configuration (Settings → Billing → Customer portal).

### B3. Live billing webhook
- **Do:** Add an endpoint `https://inscrivo.com/api/stripe/billing` on **your account** (not Connect) with `checkout.session.completed`, `checkout.session.async_payment_succeeded`, `checkout.session.async_payment_failed`, `customer.subscription.created`, `.updated`, `.deleted`, `invoice.paid`, `invoice.payment_failed`. Add its secret as `STRIPE_WEBHOOK_SECRET` in Production, redeploy.
- **Check:** Unsigned `POST` answers `400`; a test delivery answers 200.
- **Undo:** Disable the endpoint; remove the variable.

**Done 2026-12-18 (B1–B3):** lookup keys set on the 4 live Basic/Standard prices; portal configuration `bpc_1UoBA825az0Y8BLQ3zHezL9n`; billing webhook `we_1UoBA925az0Y8BLQCbsA70yb`; `STRIPE_WEBHOOK_SECRET` in Production, redeployed, checks passed. Part A: A2–A4 done the same day (Connect webhook `we_1Uo7IB25az0Y8BLQ16OZb7ZU`, account events destination `ed_61VxVFXNDPhqShJM616UhweF0HSQCBNSV05IiROtMXNY`), A1 done by the user; A5 waits for a business to connect.

### B4. Retire v1
Each of these is its own approval. **Done 2026-12-18 (1–3, and 4 by the deletion):** payment link `plink_1URl4G25az0Y8BLQod90Szl1` (Arsenal's v1 custom link) deactivated, its page says deactivated; v1 webhook `we_1URkzs25az0Y8BLQkgybAxzq` deleted (the live endpoints left are the billing and Connect ones); the `inscrivo-billing` Vercel project deleted (its URL answers 404), which took its v1 price and portal variables with it; the `inscrivo` project never had them and no code reads them. Stripe had 0 customers and 0 subscriptions.
1. Deactivate the one active v1 payment link. Check: the link URL shows "no longer active". Undo: reactivate it.
2. Delete the v1 webhook that points at `inscrivo-billing.vercel.app`. Check: the endpoint list no longer has it. Undo: recreate it (keep its secret out of git).
3. Delete the `inscrivo-billing` Vercel project. Check: the project is gone and nothing else references it. Undo: none (redeploy from the InscrivoSites repo if needed); keep the repo until the end.
4. Remove `BILLING_PORTAL_URL` and the `STRIPE_<TIER>_*_PRICE_ID` variables from any Vercel project that still has them. Check: no code reads them (`grep` in both repos). Undo: re-add from a saved copy.

## Part C: hosted database step (needs approval, done through the Supabase MCP)
- **Do:** Apply the Phase 8 migrations with `apply_migration`, then set each version in `supabase_migrations.schema_migrations` to the local filename.
  - `20261217100000_billing.sql`, `20261217110000_billing_announce.sql` and (2026-12-18) `20261218100000_billing_rederive.sql` are applied: the last is (round-3 review fixes: `record_subscription` keeps a payment on a removed offer, `apply_billing` handles a business with no subscription in the billing mode, and `rederive_billing()` for the mode switch). It only replaces functions and adds one, with no data change.
  - Applied 2026-12-18: `20261218110000_billing_mode_switch.sql` (round-4 review fix: a trigger on `platform_settings.billing_livemode` re-derives every business and its locks in the same transaction as a mode switch). Adds one function and one trigger, no data change.
  - Switch the billing mode from /ops → Settings, which also clears the cached settings. A switch made in SQL by hand recomputes every business the same way (the trigger), and billing decisions and emails read the mode fresh, but dashboard pages can show the old mode for up to 5 minutes.
- **Check:** The 3 live businesses: `billing_state = 'demo'`, `locked_at is null`, same entitlements as before; `select * from platform_settings` has one row with `billing_livemode = true`; the dashboards of all 3 still open.
- **Undo:** Not automatic. Take a note of `plan` and `entitlements` of the 3 rows before applying (they are `free` and `{}` today); a reverse migration is written alongside if you ask for it.
