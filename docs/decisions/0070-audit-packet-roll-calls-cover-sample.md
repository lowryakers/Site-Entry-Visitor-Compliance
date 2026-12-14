# 0070 The audit packet: roll calls, a fuller cover and a public sample

**Status: Accepted (owner, December 14, 2026).**

Extends decision 0015 (the audit packet and spreadsheet) and decision 0018
(roll calls). It changes no table and adds no migration.

**Problem:** an auditor asks for evacuation drill records as well as visits,
and wants the period at a glance before reading page by page. A plant manager
deciding whether to buy wants to see a real packet before signing up.

**Decided:**

- **Roll calls in the packet.** After the visits, a "Roll calls" section lists
  each roll call started in the range: when and by whom it was started and
  finished (or that it was still open), "n of total accounted for", then each
  person on its list with who marked them accounted for and when, or "Not
  marked accounted for" in bold. A packet with no roll call in the range has no
  such section. A roll call is called across the whole site, so its day and
  times are the site's own (the first location's zone, as the packet's own
  time already is).
- **A roll-calls spreadsheet.** `GET /api/staff/exports/roll-calls.csv`, a third
  link under the two downloads in the visit log, same rules as the visits
  spreadsheet (owners and admins, not other staff; the same date range; audit-logged as
  `visits.exported` with format `roll-calls.csv`; formula-safe cells; a
  byte-order mark). One row per person per roll call, with these columns:
  roll call started, started by, finished, finished by, accounted for, on the
  list, time zone, first name, last name, company, visitor type, marked
  accounted for, marked by, roll call, visit record. A roll call with nobody on
  its list is still one row, so every roll call held appears.
- **A one-page cover.** The cover 0015 described (site, dates, counts, who made
  it and when, how to verify the fingerprints) now has a summary and a page of
  its own; the visits start on page two. The summary: visits by visitor type;
  certificates missing or expired at sign-in (how each stood at sign-in, so a
  certificate staff added later does not change the count); sign-ins refused;
  roll calls held.
- **Refusals are a count, never who or why.** The count is of audit-log
  `visit.blocked` rows (a screening stop, or a missing document at a site that
  requires one), by the day at the location the visitor tried to enter. The
  query reads the count and the entry point, nothing else; the name, email and question
  in those rows are never read for the packet. Screening answers stay as
  decision 0021 has them: a visit shows "Passed screening", never an answer,
  and the packet and spreadsheets print the result even if a record were ever
  to carry an answer (a test feeds one in and looks for it).
- **A public sample packet**, at `/sample-audit-packet.pdf` and
  `/es/sample-audit-packet.pdf`, for the pricing page to link to. It is made by
  the same code as every packet, from the demo site's set-up (decision 0049:
  "Sample Foods Plant", America/Denver, built from the food pack, its sample
  host) and a fixed week of made-up visitors, one roll call and two refusals.
  - **It reads no database.** The demo's rows are erased every night and belong
    to an organization; the sample is built from the pack and fixed values in
    `apps/api/src/exports/sample.ts`, so it is the same every time, never empty,
    and cannot show any site's records. Emails are `@example.invalid`, phones
    `(555) 010-01xx`, staff are "Sample manager" and "Sample supervisor".
  - **It says it is a sample** in bold on the cover, so it is never taken for
    a site's record.
  - **Served** inline as `application/pdf`, made once per language and kept in
    memory, `cache-control: public, max-age=3600`, `X-Robots-Tag: noindex`
    (pricing links to it; it is not a search result of its own), rate-limited
    to 30 a minute per address, and listed among the reviewed public routes.
    It is served whether or not the live demo is switched on.
  - The site's copy check (no claims the product cannot back up) now reads every
    PDF a public route makes, as well as the files on disk.

**Rejected:**

- **Building the sample from the demo site's live rows.** Empty after each
  night's wipe, different on every request, and a reader of an organization's
  data on a public route.
- **A ZIP of the packet and both spreadsheets.** Rejected in 0015 for phones;
  a third link is one tap.
- **The reason for each refusal on the cover.** A screening reason can be
  health information (0021).

**Rollback:** remove the two sample routes from `server.ts` and the routes
list, the third link, and the roll-call section and summary from `pdf.ts`. No
data changes.
