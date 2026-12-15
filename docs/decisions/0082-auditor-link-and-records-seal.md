# 0082 Auditor links and the nightly records seal

**Status: Accepted (owner, December 14, 2026).**

Extends decision 0005 (finding the customer from a token), 0015 and 0070 (the
audit packet) and CLAUDE.md rule 2 (evidence is append-only). Migration
`0039_auditor_links_and_seals.sql`.

**Problem:** an auditor asks for the records, and today the site downloads a
packet and emails it. The auditor cannot search it, cannot check it themselves,
and has only the site's word that nothing was changed after the fact.

**Decided:**

- **Share with an auditor.** Under the three downloads in the visit log, owners
  and admins (not other staff) make a link to the dates already chosen there,
  working through the end of a day they pick at the site: 7 days from today
  unless changed, 30 at most, today at the soonest. One tap makes it. The
  address is shown once, with a copy button; only the SHA-256 of its random
  token (192 bits) is stored, as for QR posters. The links still working are
  listed with who made each and how often it was opened, each with "Stop link",
  which ends it at once. Making and stopping a link are audit-logged.
- **Resolved like a QR code.** The token reaches its site through one reviewed
  `SECURITY DEFINER` function, `app.resolve_auditor_link`, owned by
  `app_resolver`, which answers only for a link not stopped and not past its
  end. Everything after runs inside `withTenant`. A stopped, expired, unknown or
  malformed link is the same 404 as an address that never existed.
- **The auditor's page** (`/auditor/<token>`, its own download like the
  booking pages): the site, the range and the link's last day; the audit
  packet, made by the same code as the site's own, saying it was made through
  "an auditor's link from" the person who shared it; the newest seal; "Check
  this record"; and a search of the range's visits by name or company. Nothing
  there changes a record. Its four API routes are public, rate-limited and on
  the reviewed list. Each opening of the page, the packet or the check writes an
  audit entry (`auditor_link.opened`, actor `auditor`, the link and what was
  opened: never a name or an address). Searching does not, as it happens on
  every keystroke of a page already logged as opened.
- **No screening answers** (decision 0021). The page and its search list
  visits, never answers; the packet prints "Passed screening" as it always has.
  A test checks the page, the search, the check and the packet for the
  questions and for a refused visitor's name.
- **"Check this record"** works out every fingerprint again from the records as
  they are now: each wording signed in the range (and each earlier one a visit
  in the range relied on, decision 0035) against the fingerprint every one of
  its signatures carries; and each sealed day in the range against its seal.
- **The nightly seal, per site.** For each day, a SHA-256 over that day's
  evidence, chained to the previous day's seal, in `record_seals`
  (append-only; a linear chain, since no seal can be named twice). The evidence
  is the append-only rows whose time falls in that day in the site's zone:
  agreement wording, signatures, signatures reused, documents, documents on
  visits, and the audit log. Each row is written as a JSON array of fixed
  columns, in an order that sorts by ids, not by text collation, with times in
  UTC; a column added to a table later does not change a past day.
  - A seal's hash is `SHA-256("<previous hash or empty>:<day>:<zone>:<rows>:<digest>")`,
    in `app.seal_hash` and, separately, in the API; a test checks they agree.
  - `app.seal_records()` (the second reviewed definer function) runs hourly so
    "nightly" holds through restarts. It seals each whole day not yet sealed,
    oldest first, from the day the site was created, once the day ended an
    hour ago at the site. At most 400 days a site a run, so a first run over a
    long history catches up in a few hours. The demo site is never sealed: its
    rows are wiped every night (decision 0049).
  - The seal is made nightly but **emailed weekly** (owner, December 14,
    2026): the owners' weekly email (PR-P) lists the week's seals, a copy
    that lives outside Entrisa. The seal run itself sends no email; a test
    checks it writes none. The week's seals come from `sealsForWeek` in
    `apps/api/src/domain/auditor.ts`, over `app.seals_for_week(org, week
start)`, which a definer function building the email can call directly.
  - The packet's cover prints the newest seal, says days after it are not
    sealed yet, and explains it in plain words. We say "tamper-evident", never
    "certified" or anything like it.
- **What breaks the chain.** A changed or removed row of a sealed day changes
  that day's digest, so its seal and every seal after it, the newest (the one
  printed in the packet and emailed that week) included, no longer work out. The check reports the days in its range from
  the first broken one on. A seal rewritten to fit changed records breaks the
  next seal's link to it. The check answers for its own range: a change before
  the range is outside what the auditor was shown.
- **The record period** (decision 0021). The nightly purge removes rows older
  than the site keeps records, by design. Days before the period (plus a
  month's room, since a document added late outlives its visit's day) are
  checked by their chain only, and the page says how many.
- **What is not sealed**, each reviewed in `test/db/record-seals.test.ts`:
  Stripe's billing events (not the site's records), bills of lading (removed 90
  days after a booking that never arrived, decision 0047, well inside the
  period), reminder bookkeeping, the account's acceptance of the terms, the
  60-day refund's steps (billing, decision 0080) and the pack content a site
  started from (setup history, decision 0078; the wording visitors sign is
  sealed as agreement revisions). A
  test deletes each append-only table's rows and checks the day's digest
  changes, so a table made append-only later fails until it is sealed or listed.

**Rejected:**

- **A copy of the packet emailed to the auditor.** A file cannot be stopped,
  searched or checked, and goes wherever it is forwarded.
- **An auditor account.** More steps for a one-off visitor; a link that ends by
  itself is what a site would otherwise do by email.
- **Sealing each row's hash on insert.** The same protection with a trigger on
  every evidence table, against one query a night.
- **Whole rows (`to_jsonb`) in the digest.** A column added later would change
  every past day's digest and break every chain at once.
- **An email to the owners every night.** About 250 a year at a weekday
  site, soon filtered as noise; once a week, with the rest of the week's news,
  it is read.

**Rollback:** remove `auditorRoutes` from `server.ts`, the four public routes
and two definer functions from their lists, the share panel, the auditor page
and route, the seal on the cover, and `sealRecords` from `jobs.ts`. The tables
can stay; their rows are evidence and are kept.
