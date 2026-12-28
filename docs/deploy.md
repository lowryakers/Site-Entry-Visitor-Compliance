# Deploying on Railway

One Railway service runs the API and serves the web app; one Railway Postgres
holds the data. Build, start, health check and the pre-deploy step are in
`railway.json`, so they change in review, not in a settings screen.

What happens on each deploy:

1. **Build:** Railpack installs dependencies (pnpm, Node 22) and builds the web app.
2. **Pre-deploy:** `pnpm --filter @app/api release` applies pending migrations. On
   the first deploy only, with `DATABASE_ADMIN_URL` set, it first creates the
   `site_entry` database and its two roles (see `apps/api/src/db/provision.ts`).
   If this step fails, the deploy stops and the previous version keeps running.
3. **Start:** `pnpm --filter @app/api start`; Railway waits for `/api/health` to
   answer before sending traffic.

## One-time setup

1. **Postgres:** on the project canvas, use **Create** (top right; older
   accounts show **New**), then **Database → PostgreSQL**. Or press Ctrl/Cmd+K and
   type "Postgres". Keep the service name `Postgres`; the variables below refer
   to it by that name. If your plan has a **Backups** tab on the Postgres
   service, turn backups on: signatures are evidence. Prove a backup restores:
   `docs/restore-test.md`. Those backups cover Postgres only: uploaded files
   live in the bucket (see "The file bucket" below), which they do not cover.
2. **App service → Settings → Source:** branch `main`, and turn on **Wait for
   CI** so only commits that pass every check deploy.
3. **App service → Variables → Raw Editor**, paste, and replace the two
   passwords with long random strings of letters and digits only (they go into
   connection URLs, where symbols need escaping):

   ```
   SE_OWNER_PASSWORD=<random letters and digits, 32+>
   SE_API_PASSWORD=<different random letters and digits, 32+>
   MIGRATION_DATABASE_URL=postgres://se_owner:${{SE_OWNER_PASSWORD}}@${{Postgres.RAILWAY_PRIVATE_DOMAIN}}:5432/site_entry
   DATABASE_URL=postgres://se_api:${{SE_API_PASSWORD}}@${{Postgres.RAILWAY_PRIVATE_DOMAIN}}:5432/site_entry
   DATABASE_ADMIN_URL=${{Postgres.DATABASE_URL}}
   NODE_ENV=production
   TRUST_PROXY=true
   PUBLIC_URL=https://<your-domain>
   EMAIL_TRANSPORT=resend
   RESEND_API_KEY=<from Resend>
   EMAIL_FROM=Entrisa <hello@entrisa.com>
   BOOKING_LINK_SECRET=<random, 32+ characters: openssl rand -base64 32>
   ```

   - `PUBLIC_URL` is the address people use (the generated Railway domain for
     now). Links in emails point there, and the app refuses change requests
     that come from any other site, so it must match exactly, with `https://`
     and no trailing slash.
   - With `NODE_ENV=production` the app refuses to start on `EMAIL_TRANSPORT=log`
     or `file` (decision 0123): a sign-in link is a session, so it is emailed,
     never written to the deploy logs. The log transport writes only which
     template went to which domain. Postmark (`EMAIL_TRANSPORT=postmark`,
     `POSTMARK_SERVER_TOKEN`) still works, but the Privacy Policy lists Resend.
     A staging service without email set up runs with `NODE_ENV=development`.
   - With `NODE_ENV=production` the app also refuses to start without
     `BOOKING_LINK_SECRET` (decision 0126): a booking's manage and details
     links are worked out under it, so a booking page's resend can show them
     again. Keep it secret and never paste it anywhere else. Changing it
     leaves links already sent working; only a resend from before the change
     is refused.
   - `ALLOW_DRAFT_PACKS=true` (not in the block above) offers every industry
     pack at sign-up, drafts included. Dev/staging only: add it on a staging
     service if you want drafts there. Production offerings = reviewed packs +
     packs with signUp 'offer' (decision 0033). Never set it in production.
   - `DEMO_ENABLED` (not in the block above; off by default) turns on the
     live "try a check-in" demo at a made-up site and the front page's band
     for it (decision 0049). Do not set `DEMO_ENABLED=true` until Privacy
     Policy 2026-12-6 is published and live.

   Railway provides `PORT` itself; do not set it.

4. **App service → Settings → Networking → Generate Domain** for a
   `*.up.railway.app` address. A custom domain comes later.
5. Deploy. In the deploy logs, the pre-deploy step prints
   `Database and roles provisioned` and the migrations it applied.
6. **Delete `DATABASE_ADMIN_URL`** from the app service's variables. The app
   never needs administrator access to run, and later deploys only migrate.

## Switching on billing (Stripe)

Billing is off until these are set; QR codes stay live meanwhile.

1. In Stripe (test mode first, then live): create one product (the
   product's name, e.g. "Entrisa"), with two recurring US-dollar prices, tax
   behavior exclusive, each found by its **lookup key** (decision 0067):
   - monthly: 4900 cents every month, lookup key `entrisa_location_monthly`;
   - yearly: 49000 cents every year, lookup key `entrisa_location_yearly`.

   Checkout asks Stripe for the active price under each key and starts only
   when it is exactly the published price (`PRICES` in
   `packages/shared/src/plans.ts`): recurring, USD, the plan's interval, that
   amount. Anything else, or a missing price, and checkout answers "billing
   unavailable" (502) and logs why, at most once a minute; start-up logs
   whether both prices resolve. To change a price later: create the new price
   with the same lookup key and "transfer lookup key" on, change `PRICES` in
   the same release, and keep the old price active: subscriptions on it keep
   it. Never archive a price a subscription still uses.

   Give the product the tax code `txcd_10103001` (software as a service,
   business use). A new Stripe account has Managed Payments on by default
   (Stripe as merchant of record, handling sales tax), and checkout fails
   without a tax code. Whether to keep Managed Payments is a business decision
   (`docs/launch-checklist.md`); the tax code is right either way.

2. Developers → Webhooks → add endpoint `https://<domain>/api/billing/webhook`,
   listening for `customer.subscription.created`, `.updated`, `.deleted`,
   `.paused` and `.resumed`.
3. Settings → Billing → Customer portal: allow updating payment methods,
   switching between the two prices (quantity not adjustable: the app sets
   it to the number of locations, decision 0095), and cancelling at the end
   of the period.
4. App service variables:

   ```
   BILLING_PROVIDER=stripe
   STRIPE_SECRET_KEY=<sk_test_... from Developers → API keys>
   STRIPE_WEBHOOK_SECRET=<whsec_... from the webhook endpoint>
   ```

   `STRIPE_PRICE_MONTHLY` and `STRIPE_PRICE_YEARLY` are no longer read
   (decision 0067): the prices are found by lookup key. Set or not, they change
   nothing, and they may be deleted from Railway.

   Pilot and deal discounts are Stripe promotion codes (decision 0104):
   Product catalog → Coupons → a coupon (percent or amount off, "repeating"
   for a number of months), then a promotion code for it. Monthly Checkout
   shows the code field; yearly Checkout takes no code (a months-long coupon
   would take a whole yearly invoice). Nothing is set in Railway or in code.

   The cancel page's retention offers (decision 0038) use two coupons that
   must exist in Stripe, in test and live: `entrisa_retention_50_3mo` (50%
   off, repeating, 3 months) and `entrisa_retention_1mo_free` (100% off,
   once). The ids are in code; nothing is set in Railway, and
   `STRIPE_COUPON_RETENTION_50` / `STRIPE_COUPON_RETENTION_FREE_MONTH` are no
   longer read. At start-up the app reads each one; a coupon that is missing
   or different is logged at error level and that offer is not made.

   In Settings → Billing → Customer portal → Cancellations, turn
   off "Cancellation reasons" (Entrisa asks) and leave Stripe's own
   "Retention coupons" off (Entrisa picks the coupon per session).

   **The "Manage card, invoices and plan" portal has no Cancel** (decision
   0041), so cancelling always goes through Entrisa's reason step. Nothing to
   set up: the first time someone opens it, the app finds its own portal
   configuration (metadata `purpose=manage_no_cancel`) or creates it, using the
   account's **default configuration as the template**: the same business
   profile, return address, customer details, card and invoice settings and
   plan-switch settings (allowed updates, proration, trial behaviour), with
   cancelling **off**. The plans a customer may switch between are exactly the
   two current prices (the ones under the lookup keys), whatever the default
   lists; a manage configuration that lists anything else (an earlier price)
   is not reused, and a new one is created (decision 0067). Quantity is always allowed when a plan's quantity is
   adjustable (a price per location); Stripe refuses the copy otherwise. The
   default itself is never edited or deleted;
   the cancel flow keeps using it, where cancelling is on. If Stripe refuses
   (for example a key without permission), the error is logged and that
   portal opens on the default, so card and invoices keep working.

   `STRIPE_PORTAL_CONFIGURATION_MANAGE=bpc_…` is an optional override: set it
   only to force a particular configuration. It is used as it is, so it must
   list only the current prices.

   **What a restricted key needs:**
   - Prices: **Read** (finding the two prices by lookup key, decision 0067).
     Without it no checkout can start.
   - Coupons: **Read** (the start-up check of the retention coupons). Without
     it no retention offer is made.
   - Billing portal sessions: **Write** (opening the portal).
   - Customer portal configuration: **Read and Write** (finding and creating
     the manage configuration).
   - Subscriptions: **Write**. "Keep my plan" calls `subscriptions.update` to
     take a scheduled cancellation off, and the 60-day refund cancels at once
     (decision 0080). Without it, the button answers with an error and the
     owner is asked to try again or email us.
   - Checkout Sessions: **Write** (starting a subscription).
   - Invoices: **Read** (the 60-day refund reads paid invoices and their
     invoice payments, decision 0080). Without it Billing shows no refund
     offer and a request answers "try again or email us"; no money moves.
   - Charges and Refunds: **Write** (Stripe has no refunds-only permission;
     the 60-day refund reads earlier refunds and issues new ones). Without it the refund answers "try again or email us", and
     the failure is written down.

   **Coming back from the portal.** Stripe sends a customer back on its own
   only after a completed flow (`flow_data.after_completion`, set on the cancel
   flow to `/app/billing?cancelled=1`). From the plain portal, the customer
   comes back by clicking Stripe's "Return to Entrisa" link, which uses the
   session's `return_url` (`/app/billing?returned=portal`). That is expected.

   The secret key and webhook secret are secrets: paste them only into
   Railway, never into a chat or a file.

## The file bucket (decision 0058)

Visitor documents and bills of lading go to the private Railway bucket
`entrisa-uploads` (US West). The app service reads five variables, set as
Railway references to the bucket: `S3_ENDPOINT`, `S3_BUCKET`,
`S3_ACCESS_KEY_ID`, `S3_SECRET_ACCESS_KEY`, `S3_REGION`. All five or none: a
partial set stops start-up with a message naming what is missing (never a
value). With none, files stay in Postgres as before. Never paste their values
into a chat, a file or a commit.

Optional: `CORS_EXTRA_ORIGINS` (comma-separated origins the bucket also accepts
browser uploads from, for example a staging address); `STORAGE_SWEEP_DRY_RUN=true`
(the nightly orphan sweep only logs counts). `S3_FORCE_PATH_STYLE` is for a
local MinIO only; never set it in production.

**Backups:** the bucket is **not** covered by the Postgres backups. Railway
buckets have no versioning and no snapshots; a deleted bucket can be restored
for 52 hours. A lost bucket means lost files. Recommended next step (not done
yet): a weekly copy of the bucket to a second provider.

### After the first deploy with the bucket

1. Open `https://app.entrisa.com/api/health/storage`: expect `"storage":"ok"`.
2. CORS: the release step sets the bucket's CORS rule (best effort, 5 s). If
   the deploy log shows a storage CORS warning, run it once by hand in a
   Railway shell on the app service: `pnpm --filter @app/api storage:cors`.
3. Backfill, dry run first: `pnpm --filter @app/api storage:backfill -- --dry-run`
   prints how many rows and bytes would move (expected 0 today). If it is not 0,
   run it with `--apply` inside its 02:00 to 06:00 (Denver) window.

### Monitoring (Railway and the uptime monitor)

1. **Disk alert on Postgres:** Railway → the project → **Observability** tab →
   add a **Disk usage** widget for the `Postgres` service → on the widget, the
   **three-dot menu** → **Add monitor** → above **70%** → notify by **email**.
2. **Bucket check:** in the existing uptime monitor, add a second check on
   `https://app.entrisa.com/api/health/storage` with the keyword
   `"storage":"ok"`, alerting when the keyword is missing for 5 minutes. Keep
   the first check on `/api/health` as it is: it never depends on the bucket,
   so a bucket outage never fails a deploy.

## Checking a deploy

- `https://<domain>/api/health` answers `{"status":"ok","database":"ok"}`. If
  not, it answers 503 with `unreachable` or `not_migrated`, and the deploy log
  has a line `health check: database not ready` with the exact cause.
- `https://<domain>/api/health/storage` answers 200 with `"storage":"ok"`
  (or `"off"` where no bucket is set).
- Sign up at `https://<domain>/signup` and follow the link in the email.

## Changing the database

Write a new numbered file in `apps/api/migrations/`; never edit a merged one.
It is applied by the pre-deploy step of the next deploy. A migration that fails
stops the deploy before the new version starts.
