# Architecture

## Shape

```
apps/web  ──HTTP + @app/shared contracts──▶  apps/api  ──Kysely──▶  Postgres
(React, phone first)                         (Fastify)               (RLS per customer)
                                                 │
                                                 ├─ in-process jobs: email outbox, webhook outbox, chat outbox,
                                                 │  auto sign-out, document reminders, file
                                                 │  verifier and deletions (src/jobs.ts,
                                                 │  src/storage/jobs.ts, src/webhooks/)
                                                 └─ logos in Postgres (bytea)

apps/web  ──signed PUT (10 min)──▶  private bucket (Railway, S3-compatible, US West)
                                     visitor documents and bills of lading (decision 0058)
```

- **One deployable API, one web bundle, one Postgres.** No microservices. A lean
  team runs this, so every moving part has to earn its place.
- **TypeScript end to end, run without a build step on the server.** Node 22
  strips types natively; `tsc` only checks them.
- **Contracts in `@app/shared`.** Every request and response is a zod schema used
  by both sides. The API validates inputs and serializes outputs against it.

## Tenancy

Shared database, shared schema, `org_id` on every row, isolation enforced by
Postgres row-level security rather than by remembering a `WHERE` clause.

- The API connects as a runtime role that owns nothing and cannot bypass RLS.
  Migrations run as a separate owner role. See `apps/api/src/db/provision.ts`.
- `withTenant(db, orgId, work)` opens a transaction and sets `app.org_id` for that
  transaction only. Every policy filters on it. Outside `withTenant`, a query sees
  no customer rows: it fails closed.
- Foreign keys between tenant tables include `org_id`, because a foreign key check
  ignores RLS. Without that, a row could reference another customer's row by id.
- A visitor scanning a QR code has no session. The token is resolved through one
  narrow `SECURITY DEFINER` function (decision 0005), never by switching RLS off.

## Evidence

Agreement revisions, signatures and the audit log are append-only, enforced by
triggers that refuse UPDATE, DELETE and TRUNCATE for every role, including the
owner. Re-issuing an agreement creates a new revision; every signature records
the revision, its content hash and the language signed. Industry packs are copied
into a customer's account at sign-up, so updating a pack never changes a
customer's live wording. What was copied, and from which pack version, is
recorded (`pack_baselines`); a later version is offered in Setup and applied
when an owner or admin taps it, and then as new revisions (decision 0078).

Carried over from ReadyDoc: an automatic sign-out is recorded as such and never
presented as a person leaving at that time.

## Domain model

Organization → locations (the billing unit) → entry points (QR posters, kiosks)
→ visitor types (questions as validated data, agreements in a set order) →
people (deduplicated by email) → visits → signatures. Agreements hold their
wording in append-only revisions. Industry packs (`packs/*.json`) are copied
into a customer at sign-up by the same code the tests and seed use.

The visitor flow: scan → choose type → details → questions (a screening answer
can stop entry, which is recorded) → each agreement, signed → phone pass with a
live clock → sign out from the pass, or by scanning the QR code again.

## Files: the private bucket (decision 0058)

Contractor certificates (`documents`) and bills of lading (`booking_files`)
live in a private Railway bucket, not in Postgres. The database holds records
only. Logos stay in Postgres (small, one per customer).

- **Key layout:** `<org_id>/<random uuid v4>`. No name, email or file name. The
  row keeps `storage_key`, `size_bytes` and `sha256`; a row holds its bytes or
  a key, never both (rows from before the move keep their bytes until the
  backfill).
- **Upload, in words:** the page asks the API for an upload (kind, type, size,
  SHA-256 worked out in the browser). The API checks the same rules as before
  (access, daily cap, rate limit, demo), writes a `pending_uploads` row in one
  short transaction, and returns a PUT signed for 10 minutes with type and
  length in the signature. The browser sends the file to the bucket. When the
  sign-in (or late document, or booking) names the upload, the API checks the
  object outside any transaction (HEAD: size and type; then the first 4 KB
  must be that photo or PDF type), within 3 seconds, then a short transaction
  inserts the rows. If the bucket is slow the upload stays pending, linked to
  its visit or booking, and the verifier job records it later.
- **Download, in words:** staff open a file; the route checks access as before
  and reads only the key and type; after the transaction it answers 302 to a
  GET signed for 60 seconds, `no-store`. The file never passes through the API.
- **The interface** (`apps/api/src/storage/types.ts`): `presignPut`,
  `presignGet`, `head`, `readRange`, `delete`, `list`, `ping`, plus `put` and
  `getStream` for the backfill. Two drivers: `s3` (the bucket) and `postgres`,
  used only when `S3_BUCKET` is unset (development, tests, CI): then the entry
  page is told `uploads: 'inline'` and files go inside the request into
  Postgres, exactly as before. The five `S3_*` variables are all or none.
- **Limits on every bucket call** (the bucket is on the public internet, not
  Railway's private network): connect 2 s, request 5 s (the 4 KB read 3 s);
  retries only for HEAD, ranged read, delete and list (3 attempts, backoff
  100 ms to 1 s with jitter, inside the budget); presigning is local math. A
  breaker opens after 5 failures in 30 s, stays open 30 s, then lets one probe
  through. At most 8 calls in flight per instance; the ninth fails at once.
  No transaction or pool connection is ever held across a bucket call (a test
  guard makes that throw across the whole API suite).
- **What a bucket outage looks like.** To a visitor at a site that lets people
  in without a document: nothing slows; sign-in completes and the confirmation
  shows "Waiting for upload" with Retry. At a site that stops entry without a
  current document: the page waits at most 45 s for its upload, the API at
  most 3 s more, then a clear message in English or Spanish ("We could not
  save your document. Try again, or ask your host to let you in.", a 503 with
  `Retry-After`), never a 500 or an endless spinner. To staff: the visit shows
  each document as Received, Waiting for upload or Not received (30 minutes
  without it), with the late-document button to attach one. Opening a stored
  file still works when the API is up (signing a link needs no network); if the
  bucket itself is down, the new tab shows the bucket's own error. `/api/health`
  never depends on the bucket; `/api/health/storage` reports it.
- **Deletion:** the purge functions list each deleted file's key in
  `storage.deletions` in the same statement; a job deletes them every 5
  minutes. A nightly sweep (02:30 Denver) deletes objects over a day old that
  no row refers to (at most 5000 a night; `STORAGE_SWEEP_DRY_RUN` only counts).
- **Disk space, honestly:** setting old `bytea` to null frees the space for
  reuse inside Postgres; it does not shrink the volume's file. Shrinking needs
  `VACUUM FULL` or `pg_repack`, which is not needed now.
- **Backups:** the bucket is **not** covered by the Postgres backups. Railway
  buckets have no versioning or snapshots; a deleted bucket can be restored for
  52 hours. A lost bucket means lost files. Recommended follow-up (not done
  yet): a weekly copy of the bucket to a second provider.
- **CORS:** `storage:cors` sets the bucket's rule from the app's own `S3_*`
  variables: origins `PUBLIC_URL`'s plus any in `CORS_EXTRA_ORIGINS`, methods
  PUT, GET, HEAD, headers `Content-Type`, `Content-Length`, `x-amz-*`, exposes
  `ETag`, max age 3000 s. If the provider refuses named origins, the fallback
  is `"*"`: the signed URLs, not the origin, are the access control. The
  release step tries it with a 5 s limit and only warns on failure.
- **Backfill** (`pnpm --filter @app/api storage:backfill`, once, by hand): dry
  run by default; `--apply` moves rows in small batches inside a 02:00 to 06:00
  Denver window, verifying size and SHA-256 by reading each file back before
  `app.move_to_storage` nulls its bytes. `--pause` / `--resume` work mid-run.

## Webhook (decision 0077)

A site can send each sign-in and sign-out to one https address, signed with
HMAC-SHA256 over the time and body (`Entrisa-Signature: t=...,v1=...`). A
trigger on `visits` queues a row in `webhook_deliveries` in the same
transaction; a job sends it with retries (1 minute doubling to 2 hours, 10
tries). Every delivery re-resolves the name and connects to public
addresses it just checked; no redirects; 10 s; the reply's body is never
read. The payload is built at send time from an allowlist and never holds
screening answers. The signing secret is stored encrypted under
`WEBHOOK_SECRET_KEY`; without that variable the feature is off.

## Chat host alerts (decision 0113)

Each host alert email can also go to a Slack channel (one-click OAuth,
`incoming-webhook` scope), a Microsoft Teams channel (Workflows webhook) or a
Google Chat space (webhook), one connection per service per site.
`queueHostAlert` queues one `chat_deliveries` row per working connection in
the same transaction as the email, pointing at that email's
`outbound_emails` row; the message is built at send time from that row's
data through an allowlist (never screening answers, the reason for a stop, a
signature, a document, a phone or an email). A sent email keeps its data
while a chat delivery waits for it; `app.claim_chat_deliveries` clears it
once none does. A job sends through the webhook's sender (decision 0077:
fresh DNS, public addresses only, pinned, no redirects, 10 s, body unread),
with the same retries; 404 or 410 marks the connection to reconnect.
Addresses are stored encrypted (AES-256-GCM, bound to site and connection)
under `CHAT_ALERTS_KEY`; without it the feature is off. `SLACK_CLIENT_ID`
and `SLACK_CLIENT_SECRET` turn on "Connect Slack". None is ever logged.

## Milestones

- **M0** foundations (done).
- **M1a** the visitor's side: QR entry, visitor types, agreements, signatures,
  pass, self sign-out (done).
- **M1b** the site's side (done): sign-up, sign-in by emailed link, who is on
  site, visit log, a visit in full, staff sign-out, automatic sign-out, QR link.
  Email outbox and background jobs (decision 0009).
- **M2** the ten-minute setup (done, apart from real email): lean or full
  industry packs, conditional questions, editing questions and agreement
  wording (new revisions), logo, printable QR poster, Stripe billing with a
  14-day trial (decision 0011), and the ten-minute setup eval.
- **M3**, in this order (decision 0014: built for the site with few visitors):
  audit exports (done, decision 0015), contractor documents (done, decision
  0016; reading certificates automatically still to come), host alerts
  (done, decision 0017), evacuation roll call (done, decision 0018).
- **M4** imports from Lobbytrack, Envoy and Sign In App. Then the trial.
