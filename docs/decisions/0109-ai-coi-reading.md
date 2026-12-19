# 0109 Reading a contractor's certificate of insurance

**Status: Proposed (December 19, 2026).** Builds on decision 0108 (the shared
AI reading service, its silent caps and `ai_usage`), 0016 and 0045 (documents
and late documents), 0058 (files to the private bucket), 0099 (the
contractor's certificate link), 0021 (screening answers), 0012 (fewest clicks)
and 0106 (per-location permissions).

## What was missing

A contractor typed the expiration date off their certificate, and staff
checked the file by eye. Lowry approved reading the certificate with AI, on by
default.

## Decided

- **On by default** wherever 0108's service is on (`ANTHROPIC_API_KEY` set,
  `AI_FEATURES` not `false`). No per-site setting. The visitor's entry config
  and the reminder page say `aiReading`; the staff session already does.
  Never at the demo site, never in a staff preview, never on an invite's own
  upload (0088), never for a certificate kept on the phone from another site
  (0096: its date was already given).
- **When it runs.** As the person picks the file, before they type the date,
  for the three uploads: the contractor at sign-in, staff adding a late file,
  and the reminder link. The page sends the exact bytes it uploads to a
  reading route; the server checks them as an upload is checked (size, then
  the file's own first bytes) and reads them through `AiService.read`, outside
  any transaction. Nothing waits for it: Continue and Save work as before
  whether the reading is back or not. The file itself is still stored by the
  existing upload path; the reading is tied to the stored document by the
  file's SHA-256, whichever comes first (a trigger on `documents` links a
  reading of the same bytes from the last day; a reading that finishes later
  links the newest document with those bytes). This means the file is sent
  twice from the phone when reading is on (once to be read, once to be kept);
  the date has to be typed before the bucket upload is issued (0058), so
  reading the stored copy first would have meant restructuring that flow.
- **An exception to 0058, on purpose.** 0058 says the API never receives a
  file in bucket mode. The reading copy is the one exception: it goes to the
  reading route alone, only while AI reading is on, is read in memory and
  never stored (its SHA-256 is kept, nothing else of the file), and no
  database connection is held while it arrives or while it is read.
  `direct-uploads.spec.ts` still checks every other API request for a file.
  The alternative, for Lowry to choose: issue the bucket upload as the file
  is chosen, with the date given later at sign-in, and read the bucket's
  checked copy; no second send, but a change to 0058's upload flow.
- **What is read.** One JSON object: insured, insurer, and for each coverage
  its type, policy number, effective and expiration dates, each with its
  legibility (`clear`, `unclear`, `missing`). The system prompt carries
  `AI_FILE_IS_DATA`, says never to guess, to mark a blurry, cut-off or
  ambiguous field unclear, to give a date only when it can be read one way,
  and never to return health or screening answers. The instruction is fixed
  text. The reply is checked with a strict schema (any extra key, wrong shape
  or non-JSON fails); a failed reply is recorded as `failed` in `ai_usage` and
  never shown. A value given for a field marked unclear is dropped; a "clear"
  date that is not a real YYYY-MM-DD is unclear; anything that looks like a
  health or screening answer is dropped (the field becomes unclear) before
  anything is stored. A reading with nothing clear is shown as nothing.
- **A person confirms, always.** What was read is shown beside the file, every
  field editable, with what could not be read blank and marked "Couldn't read
  this, please check". The expiration date is filled in only when every
  coverage's date was read clearly (the earliest), and only if the person has
  not typed one; it is marked "Filled in from the certificate, please check".
  The document's `expires_on` is always the date the person submits, as today.
  If the reading is not back, fails, is refused, times out or is over a cap,
  the form is exactly today's: no message, no mention of AI or limits.
- **Storage** (migration 0062, tenant tables, no `location_id`: staff reach
  them through a document they can open). `certificate_readings`: the
  validated reading, its SHA-256, its document once tied. `certificate_details`:
  one row per confirmation, never edited, the latest shown: who (the uploader,
  or a named staff member) and when, and for each value whether it was kept
  as read, corrected, or filled in where nothing was read. The audit log gets
  counts and ids, never a value. Both cascade with the document, so retention
  and a site's deletion take them with it; a reading never tied to a document
  is deleted after a day (`app.purge_unlinked_certificate_readings()`, a
  reviewed cross-tenant function, hourly). `documents` is untouched and stays
  append-only.
- **Staff.** The visit shows "Read by AI, not checked yet" or "Details read
  from the certificate and checked". Owners and admins can open "Check
  details" from the visit: the file beside the fields, confirm or correct,
  Save. Checking is optional, and never changes the document or its date (the
  panel says so). Any staff member can see a reading, as they can open the
  file; another site's document is a 404. A person given some locations sees
  readings of documents on their locations' visits.
- **Caps and cost** as 0108: per location, 50 a day and 500 a month, counted
  in `ai_usage`. Included in the flat price; no meter, credit or message.
- **Words.** "Read from the certificate, please check"; never "verified".
- **Public FAQ.** `/contractor-sign-in` now answers "Does it read the date off
  the certificate?" with: yes, when it can read it clearly; the contractor
  checks it before it is saved, and types it when it cannot be read clearly.
  Its sitemap `lastmod` is 2026-12-18 (the merge date, Mountain Time).

## Tests

`apps/api/test/api/certificate-reading.test.ts` (fake replies only): clear,
unclear and ambiguous dates, invalid and extra-key replies stored as failed,
refusal, cut-off, outage, timeout, cap, key unset, screening-like text,
nothing confirmed without a person, confirmations as read, corrected and
filled in, staff late file and reminder link, tenancy and roles, retention
and the unlinked purge. `no-model-calls.test.ts` now also checks that every
AI feature's prompt carries `AI_FILE_IS_DATA` and asks for no screening
answer. `apps/web/e2e/ai-coi-reading.spec.ts` on every device: a clear and an
unclear reading (English and Spanish), reading off and a failed reading, and
staff checking it from the visit, each with axe (WCAG 2.2 AA) and no sideways
scroll at the device width and at 320 px.
