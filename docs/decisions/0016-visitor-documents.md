# 0016 Visitor documents: certificates of insurance

**Decided:** A visitor type can ask for documents. The only kind for now is a
certificate of insurance; both packs ask contractors for one. At sign-in, after
the details and questions, the visitor photographs or picks the PDF and types
its expiration date. One screen.

- **Reuse:** the phone that uploaded a certificate is given a token for it (on
  the visitor's own phone, never on a kiosk; cleared by "Not you?"). On the next
  visit the certificate on file is offered with one tap while it is current.
  When it has expired, the visitor is asked for the new one.
- **Expired or missing, by default: let them in and flag it.** Staff see
  "Insurance expired" or "No insurance on file" on the on-site list and in the
  log, and on the visit. A site can switch to **block**: sign-in stops with a
  message to contact staff, and the refusal is recorded. Default is warn
  (decision 0014): a small site that turns away its own electrician over
  paperwork will switch the product off.
- **Current** means the expiration date is on or after the day at the site, in
  the site's own time zone.
- **Reminder:** 14 days before a certificate expires, each owner and admin gets
  one email listing everyone whose certificate is about to lapse: only a
  person's latest certificate, only people who visited in the last year, once
  per certificate. Runs hourly; a reviewed cross-tenant function
  (`app.queue_document_reminders`) that reads names and dates, never files.
- **Evidence:** documents are append-only, like signatures. Each visit records
  which documents it relied on and whether each was current that day, and the
  kinds it was asked for, so a missing document still shows as missing after
  the site changes its settings. Exports include them.
- **Files:** JPEG, PNG, WebP or PDF, typed from their own bytes (never SVG or
  HTML), 8 MB at most, stored in Postgres like logos. Phones shrink photos to
  2000 px before sending. Sent inside the sign-in request, so a document is
  stored only if the visit is. Staff open files from a response that cannot
  run script (`Content-Security-Policy: sandbox`).

**Rejected:** a separate upload request before sign-in (leaves orphaned files
and needs cleanup); reading the expiration date off the certificate
automatically for now (next step; the five real ACORD 25 certificates in
`fixtures/private/` are its test set); per-document pricing (decision 0010).

**Later:** reading the date and insured name automatically; more kinds
(licences, training cards); the reminder in the owner's own language once
users have one (it is sent in English for now); deleting documents after a
retention period, which needs a decision on how long evidence is kept.
