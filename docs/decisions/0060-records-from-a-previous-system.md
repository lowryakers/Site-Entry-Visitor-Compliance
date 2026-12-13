# 0060 Records from a site's previous system

**Decided:** an owner or admin can keep the visitor records from the system the
site used before Entrisa (a CSV or PDF export from paper scans, Lobbytrack,
Envoy and the like) in Setup, under "Records from your previous system". This
is version A of the import options set out on December 12, 2026. People import
(B) and imported visits (C) are not built. Imported visits were rejected
outright, because rows Entrisa didn't capture would sit beside signed evidence
in the log.

- **Kept apart, always.** The files are never turned into visits, roll-call
  entries, counts or rows in the visit spreadsheet. The audit packet lists them
  in their own section, "Records from your previous system". It shows each
  file's name, the dates it covers, who uploaded it and when, and its SHA-256,
  under the sentence "These records were uploaded by the site from its previous
  system. Entrisa did not capture them and cannot verify their contents." A file
  is listed when its dates overlap the packet's, or when it gives no dates. The
  packet never prints a file's contents.
- **What is accepted.** CSV or PDF only, decided by content, not by the name: a
  `.pdf` must start `%PDF-`. A `.csv` must be plain text (UTF-8 with or without
  a byte order mark, or a single-byte Windows encoding), with no NUL or other
  control characters except tab, line feed, carriage return and form feed, and
  must not start like a program, archive, Office file or image (MZ, ELF, ZIP,
  OLE, PDF, PNG, JPEG, GIF, gzip, Mach-O). So an `.exe` renamed to `.csv` is
  refused. Up to 25 MB per file. The file is sent as raw bytes
  (`application/octet-stream`), not base64, with that route's body limit at
  25 MB + 1 byte. Only the file's own name is kept, never a path, and it is
  stripped of control characters.
- **Who.** Owners and admins only. Staff get 403. Hosts never sign in, and a
  kiosk holds an entry token, not a session, so neither can list or download
  the files (401). Another site's file is 404.
- **Storage.** As visitor documents are stored today (decision 0016): bytes in
  Postgres, in the tenant table `previous_records`, behind row-level security.
  There are no public URLs. Downloads go through the API with the user's
  session, always as `Content-Disposition: attachment` (RFC 6266, with a UTF-8
  name), `X-Content-Type-Options: nosniff`, `Content-Security-Policy: sandbox`
  and `Cache-Control: private, no-store`. If uploads move to a private bucket
  (proposed decision 0058, not merged), this table moves with them.
- **Deleting.** The bytes go at once. The row stays, marked `deleted_at` and
  listed nowhere, so the audit log's entries still point at something, until
  retention removes it. Soft deletion was rejected in 0021 because "the data
  would still be held". Here the data does not stay: only the name, size, hash
  and uploader do.
- **Retention.** A file follows its site's period (decision 0021), counted from
  the last day it covers, or from its upload day if it gives no dates. It is
  removed by the same nightly job, through a new function
  `app.purge_expired_previous_records()` (`SECURITY DEFINER`, owned by
  `app_resolver`, listed in the definer-functions test). It is a separate
  function so that a later redefinition of `app.purge_expired_records()` (the
  bucket work redefines it) can never drop it.
- **Cancellation.** Like visit records, the files stay downloadable during the
  30 days after the subscription ends. Then `app.delete_organization()` removes
  them with everything else (it covers every table in `public`).
- **"Account data export".** Entrisa has no single account export. Its exports
  are the audit packet and the visit spreadsheet. The files are "included" the
  way visit records are: listed in the packet, and downloadable one by one in
  the 30-day window. **Owner decision:** if a one-click account export (a ZIP
  of the spreadsheet, the packet and these files) is wanted, it is its own
  change.
- **Audit trail.** Upload, download and delete each write an `audit_log` entry
  with the user, the time, the file's name and its SHA-256
  (`previous_record.uploaded`, `.downloaded`, `.deleted`).
- **Migration number 0026.** 0023 to 0025 are used by open branches.

**Rejected:** parsing the files into visits (C); a people import (B, until a
real switcher's export is in hand); showing the files inline in the browser;
public or signed URLs.
