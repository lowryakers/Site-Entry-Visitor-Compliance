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

**Still open (owner):**

- A site that signs up but never starts its trial has no subscription, so it
  is never deleted. Suggest: delete such sites after 90 days. Needs a yes.
- Whether audit-log entries made by staff (exports, setting changes) should
  also expire, or be kept as the site's own accountability record. Kept for
  now.
- The attorney should confirm the defaults (2 years; 30 days after
  cancelling) and that backups expiring on a rolling schedule is acceptable
  wording; Railway's backup retention decides how long deleted data lingers
  there.
