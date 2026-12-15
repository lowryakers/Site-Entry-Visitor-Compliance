# 0087 Turn a paper day into a record

**Status: Accepted (owner, December 14, 2026)** (PR-R of the December 14 build plan).

Extends decision 0072 (the paper sheet at the front desk), follows decision
0060 (records Entrisa did not capture are kept apart) and decision 0058 (files
go to the private bucket). Sealed under decision 0082. Migration
`0050_paper_sheets.sql`.

**Problem:** when the check-in page cannot load, people sign in on the site's
paper sheet (0072). That day then has no record in Entrisa: the audit packet
shows nothing for it, and the sheet sits in a drawer. The site needs a way to
keep it with its records without pretending it is something it is not.

## Decided

- **Setup, "Paper sheets"** (owners and admins, like records from a previous
  system; staff 403, kiosks and hosts 401, another site's sheet 404). One
  section, right after the record period: the days the sheet covers (today
  unless changed), the names on it (optional, last, one a line), then "Add
  paper sheet", which opens the phone's camera or files and sends at once. A
  photo (JPEG, PNG, WebP) or a PDF, up to 8 MB, decided by its own first bytes.
  "Print a blank paper sheet" links to the sheet from 0072, so the sheet people
  fill in and the record it becomes are in one place.
- **The fingerprint is the server's.** With the bucket on, the file goes
  straight there (0058) and the API keeps the SHA-256 it worked out over the
  copy it checked (`confirmUpload`), never the one the browser declared. With
  no bucket (development, tests, CI), the file comes in the request and the API
  hashes the bytes it received. A test declares a wrong hash and checks the
  right one is kept.
- **Never a visit.** A sheet is not a visit, a roll-call entry, a count, a
  search result (the site's or an auditor's), a webhook or a row in the visit
  or roll-call spreadsheets. `test/invariants/kept-apart.test.ts` lists every
  file that may read `paper_sheets` or `previous_records` or call the
  code that lists them, and why; any other file, written now or later, fails
  until it is reviewed. The names typed are shown only with their sheet.
- **The packet's own section**, "Paper backup, not signed evidence", after the
  roll calls and before the previous-system records: "The site filled in these
  sheets on paper and later added a photo or scan of each to Entrisa. No one
  signed them in Entrisa, and they are not counted as visits. The fingerprint
  shows whether a file has changed since it was added." For each sheet: the
  days it covers, who added it and when, the names typed (or "No names typed
  from the sheet") and its SHA-256. The cover adds "Paper backup sheets: n (not
  counted as visits)" when there are any. A sheet is listed when its days
  overlap the packet's. The site's packet and the auditor's are made from one
  function (`apartForPacket`), so neither can leave the section out. The
  packet never prints the image. "Download everything" (0069) starts from the
  earliest day a sheet covers, if that is earlier than the first visit.
- **What a sheet may cover.** Days that have passed, at the site; from the day
  the site started on Entrisa (paper from before then is a previous system's:
  the error says to add it there); inside the site's record period; 31 days at
  most per sheet, so one sheet cannot sit in every packet.
- **Sealed, so added and never changed.** A sheet is not signed evidence, but
  its fingerprint is worth sealing: `paper_sheets` is append-only (CLAUDE.md
  rule 2) and on the sealed list. `app.evidence_digest` (main's body after
  0049, unchanged) gains one part: each sheet on the day the database wrote it,
  `recorded_at`, set by `app.stamp_recorded_at` like every sealed table
  (0046), not the days it covers, which are sealed by then. As 0048 does for
  every sealed table, `app_runtime` has no UPDATE or DELETE on it. No sheet
  exists before the migration, so no sealed day changes. The
  cover's and the auditor page's words on the seal now name "paper sheets
  added".
- **No delete.** Because it is sealed, a sheet cannot be removed before its
  period ends; removing one would break that night's seal and every seal after
  it. The section says so in plain words above the button: "It cannot be
  removed, so check the photo first."
- **Retention.** A sheet goes once its site's period has passed since the
  later of its last day and the day it was recorded (`recorded_at`, the
  time the seal places it by, so the two cannot drift apart), through
  `app.purge_expired_paper_sheets()` (`SECURITY DEFINER`, owned by
  `app_resolver`, on the reviewed list), run by the nightly job after the
  previous-records purge. Counting from the day added keeps a sheet added late
  for as long as the seal check reads its day (0082 checks days inside the
  period plus a month), so a lawful purge never reads as tampering. Its bucket
  object is listed for deletion in the same statement, and the upload that
  carried it goes too; uploads never named go after 30 days. A cancelled site's
  sheets go with it (`app.delete_organization` covers every table).
- **The bucket jobs know it.** `paper_sheets` is in `RECORD_KEY_TABLES`, so
  the deletion job and the orphan sweep never delete a kept sheet's object.
- **Audit trail.** `paper_sheet.added` (type, size, SHA-256, the days, how
  many names) and `paper_sheet.downloaded` (SHA-256). Never the file's name or
  the names typed: the entry is sealed evidence of its own and lasts the
  period.

## Owner decisions

- **Removing a sheet added by mistake** is not built. If it is wanted, the
  proposal is a new append-only "removed" row and the file deleted, with the
  sheet's fingerprint kept: the seal then still checks, and the packet says
  the file was removed, by whom and when.
- **An auditor downloading the image.** The auditor's packet lists each sheet
  and its fingerprint, as for previous-system files (0060), but the auditor's
  page does not serve the image. The site can send it if asked.

## Rejected

- **Typed names as visits**, or in the visit log or search. Rows Entrisa did
  not capture would sit beside signed evidence, the reason 0060 rejected
  imported visits.
- **Extending `previous_records`** with a kind column. It takes CSV and PDF up
  to 25 MB in Postgres, can be deleted, and is not sealed; paper sheets are
  photos through the bucket, sealed and never changed. One table for both
  would need every rule twice.
- **Counting the period from the last day covered.** A sheet added three
  weeks after its day would be purged while its seal day is still checked,
  and the check would report a lawful purge as a broken seal.
- **The browser's hash as the fingerprint.** It is a claim, not a measurement.

**Rollback:** remove `paperSheetRoutes` from `server.ts`, the Setup section,
the packet section and the job's call. The table and its rows are evidence and
are kept; `app.evidence_digest` keeps its seventh part, since removing it would
change every day a sheet was added.
