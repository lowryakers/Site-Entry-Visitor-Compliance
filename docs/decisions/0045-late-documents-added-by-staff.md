# 0045 Staff can add a document a visitor sends after signing in

**Status: Accepted** (owner, December 11, 2026).

**Problem:** a contractor arrives without their certificate of insurance, skips
the document step where the site allows it, and sends the certificate by email
an hour later. Until now the visit stayed "Not given" for good, and the only
record that the site had the file was an inbox.

**Decided:**

- **Who:** an owner or an admin of the organization adds the file from the visit
  page ("Add file", an inline panel: the file, its expiration date, Save). Roles
  are organization-wide, so that means any site of the organization. Staff see
  the document's state but no button; the API refuses them (403).
- **When:** while the document is missing or expired on the visit, for a kind
  the visit asked for. Another kind is refused (400). An already-expired file
  can be added: it is kept as evidence and still shown as a problem.
- **New rows only.** The file is a new `documents` row and a new
  `visit_documents` row with `source = 'staff_later'`, `added_by` and
  `added_at` (migration 0018). The sign-in row is never changed: both tables
  stay append-only, and a CHECK keeps `added_by`/`added_at` set exactly on
  `staff_later` rows. When there are several late files for one kind, the
  newest is shown.
- **What sign-in looked like never changes.** The visit page, the CSV and the
  PDF show who added the file and when, its expiry, and how it stood at
  sign-in: "not given at sign-in" or "expired at sign-in (date)".
- **Audit:** each addition writes `visit.document_added_later` to the audit
  log with the visit, kind, document id, expiry, the file's SHA-256, the state
  at sign-in and the acting user.
- **Not offered back to the phone.** A visitor's phone offers a file again only
  with that file's own token, which the phone kept from its own upload. A late
  file gets a random token that is stored only as a hash and never returned,
  so the next visit on the visitor's phone still asks for the certificate.
- **Retention is dated from the upload day.** A late file follows the site's
  retention like any document: the link to the visit goes with the visit, and
  the file itself is purged once it is older than the retention period and no
  remaining visit uses it. Its age counts from the day staff added it, not the
  day of the visit. This was the recommended option and the owner accepted it.
- **Checks on the file** are the visitor's: a photo (JPEG, PNG, WebP) or a
  PDF, 8 MB at most, with photos shrunk in the browser by the same helper the
  visitor flow uses.

## Rollback

Forward only, like every migration here. To undo it, a later migration would
drop the three columns; no code before this one reads them.

**Not done:** adding a file to a kind the visit was never asked for, and
attaching a file sent before the visit.
