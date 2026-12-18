# 0096 A certificate that travels with the contractor

**Status: Accepted (owner, December 15, 2026)** (PR-U of the December 14 build
plan). Extends decision 0016 (a certificate offered again at the same site) to
other sites, on the visitor's own phone only. Keeps decisions 0021 (screening
answers are never kept), 0035 (agreement reuse stays within one site), 0058
(direct uploads), 0090 (nothing kept on a kiosk) and 0012 (fewest clicks).

**Problem:** a contractor works at many sites. Each site that asks for a
certificate of insurance makes them find the PDF or take a photo and type its
date again, at a gate, on a phone. Decision 0016 saves that only at the site
that already has the file.

## Decided

**The phone keeps the file, not the server.** After a sign-in the site
accepted, on a visitor's own phone (never a kiosk, the demo or a staff
preview), each new file given is kept in IndexedDB (`entrisa-phone-files`, one
record per kind, as `{ kind, expiresOn, type, bytes }`): the file as it was
sent (after shrinking), its content type and the expiry the
visitor gave. **Nothing else**: no site, pass, upload id, document token,
name, signature or answer. A file offered by token (0016) was not sent from
the phone and is not kept. A file already expired by the site's date is not
kept. A later file of the same kind replaces it.

**At another site it is offered, and one tap sends it.** On the document
step, where this site has no certificate on file for the phone (0016 comes
first) and nothing was chosen yet: "Use the insurance certificate from last
time? It expires March 3, 2027." with **Use this certificate**, **Choose
another file**, **Forget my files** and Back. One tap replaces choosing a
file, typing the date and Continue (three actions down to one; no new
required step: the screen is the same step). The offer never takes the screen
once the visitor has started choosing a file or typing a date.

**It is that site's own copy.** "Use this certificate" goes through the
site's normal direct upload (0058), exactly as if chosen now: a new ticket
for this site, a PUT to its bucket slot, a new upload id. The server hashes
and stores only what it received, under a new key of this organization. With
no bucket, or with no signal (0094), it goes inline in the sign-in. **The
servers never link the two sites:** the request carries the file, its type,
size, hash and date, and nothing else; no table has a column for "the same
file elsewhere".

**Expiry by the site's own date.** The entry page now says the site's time
zone (`EntryConfig.site.timezone`, IANA). A kept file whose expiry is before
the site's today is not offered, and is deleted from the phone. The document
step's own expiry warning and its on-file check (0016) now count by the
site's date too, as the server always did (they used the phone's).

**Deleted once expired, whenever a page opens** (Lowry, December 15). Each
time a site's page opens on a phone (never a kiosk or the demo), every kept
file whose expiry is before that site's today is deleted from IndexedDB. A
certificate whose last day is today is still valid today. The site's own
on-file token (decision 0016, `document:<site>:<kind>`) is not the file or its
date and stays, so that site can still say its copy has expired; "Forget my
files" and "Not you?" remove it.

**Each location is its own site** (with decision 0095). A second location of
the same organization has its own QR code and its own time zone: the phone's
per-site tokens are by QR code, so there the kept certificate is offered and
sent as a new upload, and its expiry is counted by that location's date
(`EntryConfig.site.timezone` is the location's). A safety video (decision 0089) is set on the organization's first location only; the certificate code
never reads or writes a video or a watch, and the offer sits inside the
document step, so a site's video step is unchanged.

**Never on a kiosk.** On a site with `kiosk: true` nothing is kept, nothing
is looked up, and the offer's code is never fetched.

**"Forget my files"** is shown on the offer and on the pass of the sign-in
that kept a file ("Your insurance certificate is kept on this phone, so you
can use it at another site."). It deletes every kept file and expiry from
IndexedDB and the per-site document tokens (`document:<token>:<kind>` in
localStorage), so the phone offers nothing until a file is given again.
"Not you?" (0081) does the same.

**Agreements are never reused between sites.** Nothing of a signature or an
agreement is kept for another site; the returning token (0035) stays per QR
code. At a second site every agreement is signed.

**Bytes, not a Blob.** The file is stored as an `ArrayBuffer` with its type.
WebKit refuses a `Blob` in IndexedDB in a private window, and did so in CI's
iPhone run (nothing was kept); plain bytes are stored by every browser.

**Not in the first download.** The offer and the pass note (`KeptFile`), and
the store (`kept-files`), are on-demand files with their own words
(`files-en.ts`, `files-es.ts`). Initial JavaScript is **87.6 KB** of 90 with main merged (+0.1
KB: the calls in the check-in page). `check-initial-chunks.ts` fails if either
file or the words are in the first download.

## Checks, and how each was broken on purpose

- `apps/api/test/api/certificate-travels.test.ts`: the same PDF given at two
  sites. B's document has its own row and its own key under B, hashed by the
  server; what the phone sent B holds none of A's tokens or ids; and across
  **every tenant table** (from `TENANT_KEY`, so tables added later are
  included), no row of B holds any id of A's, or the other way round. Broken:
  a module-level value carried from A's sign-in into B's audit entry; the
  scan named `audit_log`. (Keys filed under the first organization's prefix,
  or one key reused for both, are already refused by the database.)
- `apps/web/e2e/certificate-travels.spec.ts`:
  - EN and ES, kept at A, offered at B, used: what is kept is exactly
    `bytes`, `expiresOn`, `kind`, `type`, and decision 0094's storage check
    (`e2e/kept-storage.ts`) finds no question key or wording anywhere; B gets a new ticket and a PUT to the bucket;
    every agreement at B is signed; no request at B (address or body) holds
    A's token, pass, upload id, revision ids, document token or returning
    token; "Forget my files" on the pass leaves nothing. Broken: the record
    naming its site (fails on the fields); A's returning token sent at B
    (fails); B asking about A's document token (the request scan fails); a question's key beside the certificate, with the field check taken out (the storage check fails on its own).
  - "Forget my files" from the offer (ES): IndexedDB empty, no `document:`
    key. Broken: not clearing IndexedDB; not clearing the tokens (each fails).
  - On a kiosk: no offer, its code never fetched, a file given there not kept.
    Broken: offering on a kiosk; keeping on a kiosk (each fails).
  - Expiry by the site's date: a phone in Pago Pago (UTC−11) with a
    certificate whose last day is today there; offered at a site in Pago
    Pago, not offered (and deleted) at a site in Kiritimati (UTC+14). Broken: counting every date of the kept file by the phone's date (fails). The offer's own date check is now a second line: the deletion on page open, by the site's date, removes the file first, so breaking the offer's check alone is not seen.
  - Deleted once expired: a certificate whose last day is tomorrow; the
    browser's clock moved to tomorrow (still kept), then two days on, the
    page opened at "You're signed in here" (no document step): IndexedDB is
    empty and localStorage holds nothing for it. Broken: no deletion on page
    open (fails); deleting on its last day (fails).

  - Two locations of one organization (Pago Pago and Kiritimati): a
    certificate given at the first is offered and used at the second; one
    whose last day is today at the first is not offered (and is deleted) at
    the second. Broken: the entry page giving the organization's first
    location's zone instead of this location's (fails).

## Rejected

- **A contractor profile on the server, shared by sites.** It would link
  organizations and need an account; the phone is enough.
- **Re-using the first site's stored object** (same hash, one object). It
  links the two sites in the bucket and in the rows.
- **Keeping on a kiosk** for the next visitor. It is a shared device (0090).
- **Keeping the expiry without the file** and asking for the file: saves the
  date only, not the photo, which is the slow part at a gate.

## Not covered

- The invite page (0088) neither keeps nor offers a file.
- A sign-in kept with no signal (0094) keeps no file until sent; the file is
  kept only after a sign-in the site accepted with signal.
- Safari may delete a site's storage after 7 days without a visit; the
  certificate is then asked for again, as before this decision.
