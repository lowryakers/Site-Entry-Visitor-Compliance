# 0021 Data retention

**Decided:**

- **Each site chooses** how long visit records and signed agreements are kept:
  1 to 7 years, **2 by default**, in Setup. Every night (and on each start; it
  is idempotent) records past that period are deleted: the visit, its answers,
  signatures, document links and roll-call entries; documents no remaining
  visit relied on; people with nothing left; finished roll calls; audit-log
  entries made by visitors (they carry names). Sent or failed emails go after
  90 days. Only closed visits are purged.
- **Screening answers are kept as "passed"**, never the answer, with a
  fingerprint of the questions as asked (`visits.questions_sha256`). A visit
  exists only if screening passed; a refusal is recorded without the answer.
  Visits stored before this change were rewritten the same way by the
  migration.
- **ID photos:** not collected. If such a feature is built, it is off by
  default and keeps photos 90 days at most.
- **On cancellation:** when the subscription ends (Stripe status `canceled` or
  `incomplete_expired`), staff can still sign in and export for **30 days**
  (the app says until when); then every row of the site is deleted. A site that
  subscribes again before then keeps everything.
- **The one way evidence is deleted.** Append-only tables still refuse UPDATE,
  DELETE and TRUNCATE. The trigger allows a DELETE only when it runs as
  `app_resolver` _and_ the transaction has switched on `app.retention_purge`,
  which only the reviewed functions `app.purge_expired_records()`,
  `app.delete_organization()` and `app.delete_ended_organizations()` do. The
  API's role cannot become `app_resolver`, so setting the flag itself does
  nothing; a test proves it.
- **Deleting a site covers tables added later.** `app.delete_organization`
  deletes from every table in `public` in as many passes as its foreign keys
  need, and a test fills every table for a site, deletes it and checks nothing
  of it is left and nothing of another site is touched.

**Rejected:** a separate deletion role (a new database role needs the admin
connection to re-provision production); soft deletion (the data would still be
held); purging open visits (someone may still be on site).

**Decided by the owner (December 7, 2026):**

- **Sites that never start a trial** are deleted 90 days after sign-up, by the
  same nightly job and through the same `app.delete_organization` (so the
  "leaves nothing behind" test covers it). Only where billing is on: with
  billing off (development, staging) no site has a subscription, and none is
  deleted for that reason.
- **Staff entries in the activity log** (exports, setting changes, invitations)
  expire on the site's own retention period, like visitor entries. System
  entries (billing changes, automatic sign-outs) are kept.
- Privacy Policy 2026-12-3 says both.

**Still open (owner decision):** confirming the defaults (2 years; 30 days
after cancelling; 90 days for a site that never started) and the wording about
backups expiring on a rolling schedule; Railway's backup retention decides how
long deleted data lingers there.

## Addendum, December 12, 2026: the purge never fails on a reuse row

The rule of what is kept does not change. A visit past its site's period is
kept while a kept visit relies on one of its signatures, directly or through
other kept visits (set out with agreement reuse, decision 0035, §6, and
implemented by `app.expired_visits()` since migration 0015). What was wrong is
how the nightly purge applied it.

- **The failure.** `app.purge_expired_records()` worked out the expired visits
  again in each of its statements. It removes the expired visits' reuse rows
  first and their signatures a few statements later. A visit that became past
  between the two (it was signed out, or the site shortened its period, while
  the purge ran) was not expired for the first statement, so its reuse row
  stayed, and was expired for the later one, so the signature that row points
  at was deleted. The purge then failed on
  `signature_reuses_org_id_signature_id_fkey`, and with it the whole run. In
  the test suite this happened when one file's purge met another file's visits
  being aged in the shared test database.
- **The fix (migration 0021).** The purge locks `signature_reuses` against new
  rows (a sign-in covered by an earlier signature waits for the purge to
  commit, then goes ahead), works out the expired visits once, and every delete
  uses that one set. A visit that becomes past during a run waits for the next
  night. The function is otherwise 0019's body, bookings included.
- **Never silent.** The nightly job runs the purge and the deletion of ended
  sites as separate steps; either failing is logged at error level with the
  function's name and the error, and the other still runs.
- **Tests that run the purge have a database of their own,** so no other file's
  rows can be in play; an invariant holds every such file to it.
