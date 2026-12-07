# 0015 Audit exports: a PDF packet and a spreadsheet, made on the server

**Decided:** Owners and admins download the records for any range of up to a
year from the top of the visit log, with the last twelve months chosen
already:

- **Audit packet (PDF)**: a cover (site, dates, counts, who made it and when,
  how to verify), then each visit kept on one page where it fits (details,
  answers, each signature with its drawn mark, time and wording fingerprint),
  then the full wording of every agreement revision signed in the range, once,
  in the language signed, with its fingerprint.
- **Spreadsheet (CSV)**: one row per visit, local times sortable as text,
  UTF-8 with a byte-order mark so Excel shows accents.

Rules that hold for both:

- A visit belongs to the calendar day it began **at its own location**, and
  times are printed in that location's zone, with the zone named.
- An automatic sign-out never shows as a departure time (as on screen).
- The packet recomputes each wording's SHA-256 from the words it prints and
  refuses to produce a packet if it differs from the hash stored when the
  visitor signed. A test proves the server computes it exactly as the database
  does.
- Spreadsheet cells a program would run as a formula (`= + - @`, tab, return)
  are prefixed with an apostrophe: visitors type these values.
- Every export is written to the audit log (format, dates, number of visits).
  Staff without the owner or admin role cannot export; bulk copies of visitors'
  personal details are a manager's decision.
- At most 5,000 visits per export; past that, a shorter range.

**Why server-side, not the browser's print dialog:** the same file every
time, on any phone; it can later be emailed on a schedule (decision 0014:
nothing to maintain) without anyone opening a page. pdfkit (pure JavaScript,
no browser on the server) with DejaVu Sans embedded, so names in Latin,
Greek and Cyrillic scripts print as typed.

**Rejected:** per-visit PDFs only (an auditor wants one file); a ZIP of
files (harder to open on a phone); exporting through the browser's print
dialog (looks different on every device, cannot be scheduled).

**Later:** a monthly email to the owner with the month's packet attached,
once real email (Postmark) is set up; the site's logo on the cover; scripts
DejaVu lacks (Chinese, Japanese, Korean, Arabic) when a customer needs them.
