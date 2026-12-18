# 0058 Uploads go to a private bucket, straight from the browser

**Status: Proposed** (pull request "Uploads go to a private bucket, straight
from the browser, and can never slow check-in", December 2026). The owner
decides at merge; the wording changes to legal documents are listed in the pull
request under "For Lowry to decide".

**Problem:** contractor certificates (`documents`) and carriers' bills of lading
(`booking_files`), up to 8 MB each, were `bytea` in Postgres, on a 50 GB volume
that also holds every record. Each file also passed through the API inside a
sign-in request, base64-encoded, holding a request and a database connection
while 11 MB arrived over a phone's connection. The owner's hard rule for moving
them: storage must never degrade or slow the tool. Check-in must not wait on the
bucket unless the site's own rule needs the document before entry.

**Decided:**

- **Where files live.** A private, S3-compatible Railway bucket
  (`entrisa-uploads`, US West). It is reached over the public internet (it is
  not on Railway's private network), so every call has timeouts and a breaker.
  Keys are `<org_id>/<random uuid v4>`: never a name, an email or a file name.
  The row keeps the key, the size and the SHA-256; a row holds its bytes or a
  key, never both and never neither (`num_nonnulls(data, storage_key) = 1`,
  migration 0027).
- **The browser sends the file, the API never receives it.** The page asks for
  an upload (`POST /api/entry/:entryToken/uploads`, and the same for a late
  document and a booking's bill of lading) with the kind, type, size and the
  SHA-256 it worked out (`crypto.subtle`). The API applies the same access
  checks, daily cap (`enforceUploadCap`), rate limits and demo refusal as
  before, writes a `pending_uploads` row in one short transaction, and answers
  with a signed PUT valid **10 minutes** with `Content-Type` and
  `Content-Length` in the signature. The reply has no other secret.
- **Checked before anything is recorded, never inside a transaction.** When a
  sign-in (or a late document, or a booking) names the upload, the API, before
  opening its transaction, HEADs the object (size equal to the declared size,
  1 B to 8 MB, type equal) and reads its first 4 KB, which `detectDocumentType`
  must find to be the declared photo or PDF type. All of it within **3
  seconds**. A file that fails is refused and its object deleted. The
  transaction then only inserts rows and marks the upload attached.
- **A slow bucket never stops a sign-in at a site that lets people in without
  a document.** If the bucket does not answer in time, or the file has not
  arrived, the sign-in completes and the upload stays pending, linked to the
  visit. A background verifier (every minute, leased with `FOR UPDATE SKIP
LOCKED`, 20 at a time) checks it as above and records it. Thirty minutes after
  issue (or after a retry's new link runs out) it is marked failed. Staff see
  Received, Waiting for upload or Not received; the visitor's confirmation shows
  the same, with Retry (a new signed PUT for the same slot) while the page is
  open.
- **Where the site stops entry without a current document** (`expired_documents
= 'block'`), it still does, but the file has to be confirmed first: the page
  waits at most **45 seconds** for the browser's upload (progress and Cancel
  shown), the API verifies within 3 seconds, and if that fails it answers
  **503** with a plain English and Spanish message ("We could not save your
  document. Try again, or ask your host to let you in.") and `Retry-After`.
  Never a spinner without end, never a 500.
- **Downloads** keep their checks (`asUser`, row-level security, role) and read
  only the key and type in the transaction. After it closes, the API answers
  **302** to a signed GET valid **60 seconds** with the response type and
  `inline` disposition fixed, and `Cache-Control: no-store`. Files never stream
  through the API. Rows still holding bytes (before the backfill) are served
  from Postgres as before. No other server code reads file bytes (exports and
  PDFs list documents but never read their files).
- **Every bucket call is bounded.** Connect timeout 2 s, request timeout 5 s
  (the 4 KB read 3 s). Only calls safe to repeat (HEAD, the ranged read,
  delete, list) are retried: up to 3 attempts, exponential backoff with jitter
  from 100 ms capped at 1 s, all inside the call's own budget. Presigning is
  local math: no network, no retry. A circuit breaker opens after 5 failures in
  30 s, fails every call at once for 30 s, then lets one probe through. At most
  8 bucket calls in flight per instance; the ninth fails at once, it never
  queues. No database transaction or pool connection is held across a bucket
  call; `withTenant` marks its work, and a storage call made inside throws in
  tests, with the whole API suite run that way.
- **Without a bucket nothing changes.** With `S3_BUCKET` unset (development,
  tests, CI), the postgres driver is used: the entry page is told
  `uploads: 'inline'` and files travel inside the request as before. The five
  `S3_*` settings are all or none; a partial set stops start-up with a message
  naming the missing names, never a value.
- **Inline is still accepted when the bucket is on.** A page loaded before a
  deploy may still send a file inline; it is stored in Postgres as before, so it
  never fails, and the backfill moves it later.
- **A checked file can never be swapped (December 13).** The signed PUT works
  for 10 minutes, so the object it names could be replaced after the API
  checked it. So once a file is verified, the bucket copies it to a new key
  (`<org_id>/<new uuid v4>`) that no signed PUT names; the copy is checked again
  (size, type, first bytes) and only the copy is recorded on the document or
  bill of lading. The uploaded object is listed in `storage.deletions` in the
  same transaction that records the copy. The copy runs outside any
  transaction, with the same timeouts, retries, breaker and in-flight cap as
  every bucket call (CopyObject is safe to repeat). If the copy fails or runs
  out of time, the old key is kept, the upload stays pending and the verifier
  job finishes it; where the site stops entry without a document, the sign-in
  is the same 503 as when the bucket does not answer.
- **The SHA-256 is the server's (December 13).** It is worked out by streaming
  the stored copy through the hash, outside any transaction, inside the same
  call budget and breaker. The browser's declared value is kept on the pending
  upload only; the document and bill of lading hold the server's. A failed hash
  is a bucket failure: the upload stays pending and the verifier retries it.
- **Retry (December 13, approved by Lowry).** Before sign-in, a retry gives a
  new signed PUT for the same slot, only for an upload in state `issued` that
  nothing has submitted yet (`pending_uploads.submitted_at` is null; naming an
  upload sets it in the statement that locks it). After sign-in, a document
  that never arrived can still be sent from the pass page, under these rules:
  - only that visit's own pass can retry
    (`POST /api/entry/:entryToken/passes/:passToken/uploads/retry`); another
    visit's pass, another site's, or anyone else gets 404;
  - only while the upload is still pending (not confirmed, not verified, not
    attached); once the file is received a retry answers **409**
    (`upload_received`, "This file was already received."), and the pass page
    shows Received with no Retry;
  - each retry gives the slot a **new** object key (`<org_id>/<new uuid v4>`),
    under the row's lock, in one statement, and lists the superseded key in
    `storage.deletions`; a late PUT to it changes nothing (the orphan sweep
    and the deletion job handle the object);
  - only the newest key is ever confirmed: the attach transaction locks the
    upload on the key that was checked (`lockOpenUpload(tx, id, key)`), so a
    confirm that verified a superseded key records nothing, and two concurrent
    retries leave exactly one current key;
  - a check that finds a superseded key bad never fails the slot: a refusal
    marks the slot failed only while it still holds the key that was checked
    (id and key in one statement), deletes only that key's object, and
    otherwise leaves the slot open for the newest key, which the next
    verifier run checks; the same condition applies at sign-in, to a late
    document and to a bill of lading;
  - at most **5 retries a visit in an hour** (`retries_in_window`,
    `retry_window_started_at`), then 429; the route also keeps its own per-address
    limit.
- **The failure tests measure the pool during the bucket call (December 13,
  approved by Lowry).** The check that a check-in holds no connection while it
  waits on the bucket samples the pool only while a bucket call is in flight
  (when it starts, every 2 ms, when it returns or throws), and the average must
  stay under 0.5. No sample at all fails. Sampling the whole request let CI
  load decide: a fast-failing call is shorter than the database work around it.
  Each run prints `[pool-in-flight] <fault> avg=… n=…`. Holding the
  transaction across the call (with the in-transaction guard switched off)
  reads 1.000 for every fault.
- **The public /security page is unchanged** until the bucket is live and the
  owner approves new wording. The draft is `docs/drafts/security-page-bucket-wording.md`.
  The privacy policy and DPA drafts stay as proposed.
- **The bucket's bookkeeping is outside `public`**, in its own schema
  `storage` (like `growth`, decision 0023): `storage.deletions` (objects to
  delete), `storage.backfill_state` (the backfill's place and pause switch) and
  `storage.sweeps` (which nights the orphan sweep ran). It is nobody's customer
  data, and in `public` it would be a tenant table that `app.delete_organization`
  deletes, taking with it the list of the deleted organization's objects still
  to remove.
- **Four new cross-tenant functions** (`SECURITY DEFINER`, owned by
  `app_resolver`, listed in `test/invariants/definer-functions.test.ts`), each
  answering one narrow question for a job or the backfill and never returning a
  file, a name or an email:
  - `app.move_to_storage(table, id, key, sha256)`: the backfill's move. Refuses
    a SHA-256 that is not the row's, and a key that is not the row's
    organization's.
  - `app.storage_backfill_candidates(table, after_at, after_id, limit)`: ids and
    sizes still holding bytes, a page at a time.
  - `app.claim_pending_uploads(limit)`: marks overdue uploads failed or expired
    (listing their objects for deletion) and leases the next ones a visit or
    booking waits on.
  - `app.storage_upload_counts()`: how many wait and how many failed in a day,
    for the storage monitor.
- **The one exception to append-only.** `documents` and `booking_files` stay
  append-only. The only new permitted UPDATE is the backfill's move: bytes from
  set to null with the key from null to set, the size set to the length of the
  bytes it replaces, every other column unchanged, run by
  `app.move_to_storage` with a transaction-local switch only `app_resolver`
  can use. Any other UPDATE is still refused, by every role.
- **Deletion follows the rows.** The purge functions (`purge_expired_records`,
  `delete_organization`, `wipe_demo_data`) are redefined in migration 0028 from
  their latest bodies, adding only: each delete of a document or bill of lading
  is `WITH gone AS (DELETE ... RETURNING storage_key) INSERT INTO
storage.deletions`, so the object is listed in the same statement; and uploads
  on their way to a visit or booking being removed go first (they refer to it).
  A job (every 5 minutes, 50 at a time, leased) deletes listed objects; a
  missing object counts as deleted. A nightly sweep (02:30 America/Denver, a page
  of 1000 keys at a time, at most 5000 deletions, a dry-run switch
  `STORAGE_SWEEP_DRY_RUN`) deletes objects older than a day that no document,
  bill of lading or pending upload refers to.
- **Backfill, by hand, once** (`pnpm --filter @app/api storage:backfill`).
  Dry run by default; `--apply` to move; small batches with a pause between
  rows, a time limit and a 02:00 to 06:00 America/Denver window; pause and
  resume; each row's bytes read in their own short transaction, put, checked by
  size and read back through SHA-256 before the move. Production had no
  document rows on December 11, 2026, so it is expected to move almost nothing.
- **Monitoring.** `/api/health` is unchanged and never touches the bucket (an
  outage must never fail a deploy's health check). `/api/health/storage`
  answers 200 always with the breaker, errors and slowness of the last five
  minutes, waiting and failed uploads; `degraded` when the breaker is open,
  5 or more errors, or p95 over 2 s. One log line per bucket call `{ op, ms,
ok, code }` (never a key, a URL or a credential), and a warning when the
  breaker changes state.
- **CORS** is set on the bucket by `storage:cors` (also tried by the release
  step, 5 s at most; a failure is a warning and never fails a deploy): origins
  `PUBLIC_URL`'s plus `CORS_EXTRA_ORIGINS`, methods PUT, GET, HEAD. The bucket's
  origin joins the app's CSP `connect-src` only when the bucket is on.

**Consequences:**

- The database holds records only. Setting `bytea` to null frees space for
  reuse inside Postgres; it does not shrink the volume's file. That needs
  `VACUUM FULL` or `pg_repack`, which is not needed now.
- **The bucket is not in the Postgres backups.** Railway buckets have no
  versioning and no snapshots, and a deleted bucket can be restored for 52
  hours. A lost bucket means lost files. The restore test covers Postgres only.
- A visit can show a document as waiting for a minute or so after a slow
  bucket, and as not received if the file never arrived.

**Rejected:** streaming uploads through the API to the bucket (the API would
hold every byte and a connection again); waiting on the bucket at every
sign-in (a bucket outage would stop check-in everywhere); a presigned POST
form (kept as the fallback if the live bucket turns out not to enforce the
signed `Content-Length`; the API's HEAD check guards either way).

**Follow-ups (not in this change):**

- A weekly copy of the bucket to a second provider, so a lost bucket is not
  lost files.
- On the live bucket: check that a PUT with a different length or type than
  signed is refused; if not, switch to a presigned POST with
  `content-length-range`.
- Have the bucket verify the SHA-256 (`x-amz-checksum-sha256`), once tested.
- Clean up old expired and failed `pending_uploads` rows (small; kept for now).
- `VACUUM FULL` or `pg_repack` only if the volume's size ever matters.

## Rollback

Forward only, like every migration here. Unsetting the five `S3_*` variables
switches new uploads back to Postgres at once; files already in the bucket stay
readable only while the variables are set, so do not unset them once files have
moved.

## Addendum (December 14, 2026): an upload the verifier recorded first

A bill of lading's upload names its booking, and a late document's its visit,
from the moment it is issued, so the verifier (every minute) may check and
record it between the browser's PUT and the page's own attach, or while the
page is checking it. The page's attach then found the upload no longer open
and answered 400 "already used": the carrier (or staff member) saw an error
and no file, though it was on record (seen once on the iPhone job, after #111).
Now both attaches answer with the file on record when that same upload is
already this booking's or this visit's (`recordedAlready`, `lockForPageAttach`
in `domain/uploads.ts`); the request's own checked copy is then listed for
deletion. One upload still becomes one record: whichever takes the row lock
first records it, and the other records nothing. Another booking's or visit's
upload, or one never sent, is refused as before
(`test/api/bol-verifier-race.test.ts`, `test/api/direct-uploads.test.ts`).
A sign-in's upload is not affected: it names its visit only in the sign-in's
own transaction.

## Addendum (December 15, 2026): the verifier's tests have databases of their own

The verifier claims due uploads across every organization, and each test file
runs it against its own in-process bucket. In the shared test database another
file's verifier could claim this file's upload between its ticket and its PUT,
find no object in its own bucket, and put the next check off a minute
(`next_check_at`); this file's run then skipped it (Checks failed once on
d0a061f, run 49463263236, "a late document ... the page attaches after the
verifier recorded it"). Not a product fault: with one bucket the upload is
checked again the next minute, and the page's own attach records it at once.
`direct-uploads` and `storage-swap` now use `isolatedDatabase()`, and the
purge-isolation invariant became `cross-tenant-job-isolation`: a test file that
runs a job taking the whole database from a source file whose SQL claims or
purges across organizations or works the storage schema (read from the source:
the storage jobs, the email outbox, webhook deliveries, the job runner), or
calls an `app.claim_*` or `app.purge_*` function itself, must have its own
database. It also moved `paper-forms`, `webhooks` and `account-functions`
(which claimed up to 1000 of every file's queued email) to their own.

## Addendum, December 17, 2026: Continue waits for a file still being set up

**Accepted (owner, December 17, 2026).**

Choosing a file first loads the sending code (`upload-engine`) as its own
chunk; until it has arrived the step has no upload for the file. A Continue in
that moment was dropped: the step flashed "file required", then showed the
file as "Saved" with nothing moved on, on every certificate step (the QR code,
the kiosk, the invite page). A slow connection, or a busy CI runner, made it
likely (it failed one browser run of #146).

- While a chosen file is being set up, Continue reads "Getting the file
  ready…" (the existing `upload.preparing` text, EN and ES) and is disabled.
- A submit made in that moment (for example from the keyboard) waits for the
  file and then goes on, rather than being dropped.
- The sending code is fetched when a document step opens, not at the first
  file. It stays out of the initial JavaScript.

`e2e/document-step-pending.spec.ts` delays only that chunk by 3 seconds and
checks that one tap reaches the next step, on the QR code, the kiosk and the
invite page; it fails without this change.
