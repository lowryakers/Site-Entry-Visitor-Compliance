# 0126 A resend never makes a second record

**Status: Proposed (December 28, 2026)**, a fix to adding a paper sheet
(decision 0087) and to booking a time (decision 0047). Both decisions stand.
This adds what they were missing: what happens when the same request arrives
twice.

## What happened

A read-only review of main at 6e34f5a found two requests that make a record
and could not be safely sent again:

- **Adding a paper sheet** (`PaperSheetsSection.tsx`, `routes/paper-sheets.ts`).
  When the answer was lost (weak signal, a proxy reset), the owner saw
  "Not saved", picked the file again, and the server made a second sheet. A
  sheet is sealed the night it is added and can never be removed (decisions
  0082, 0087). So the duplicate stayed in the audit packet until the site's
  retention period ended.
- **Booking a time** (`BookingApp.tsx`, `domain/scheduling.ts`). A lost answer
  and a second tap on Book made a second booking wherever the site had a free
  door. Otherwise the carrier was told their own time was taken.

## Decided

- **The page makes an id for each record it asks for, and sends it again
  unchanged with every resend.** For a paper sheet that is `clientId`, made
  when the file is picked. Picking the same file again (same name, type and
  size) after "Not saved" reuses it. The file's date is not compared, because
  a phone's photo library gives the same photo a new date each time it is
  picked. For a booking that is `resendKey`, made at the first tap on Book and
  kept until the booking is made. Both are random UUIDs.
- **A resend gets the first record back, never a second.** A sheet resent
  with its id is answered `{ status: 'recorded', sheetId, sheets }` with the
  sheet already on record, whether the resend has the same upload or a new
  one. A booking resent with its key gets the same booking, with the same
  code and the same two links. Nothing more is added or sent: no audit entry
  and no email.
- **Two identical requests at the same moment still make one record.** A
  sheet's id is held with a transaction-scoped advisory lock (as a kiosk's
  sign-in id is, decision 0090), and the unique index `paper_sheets_client`
  stands behind it. A booking is already made under its site's row lock
  (decision 0047). The resend is looked for under that lock, and the unique
  index `bookings_resend_key` stands behind it. With the bucket on, when the
  other request recorded the sheet while this one was checking the file, this
  request's checked copy goes on the deletion list.
- **The booking's links can be shown again, and only their hashes are kept.**
  With a resend key, the manage and details tokens are an HMAC of the
  booking's own id under the key. Only the key's SHA-256 is stored, beside
  the tokens' hashes as before. So neither the key nor the links can be read
  back from the database, and the resend, which carries the key, can show the
  links again. Without a key, tokens are random as before.
- **Both fields are optional in the contract.** A page loaded before this
  change keeps working as before, without the guarantee. Both pages in this
  release always send them.

Migration 0066 adds `paper_sheets.client_id` and `bookings.resend_key_hash`.
Both are written once, with the rest of the row. No existing row changes, and
paper sheets stay append-only and sealed: the API's role still has no UPDATE
or DELETE on the table.

## Rejected

- **The client's id as the sheet's primary key.** Primary keys are unique
  across every organization. A collision with another site's row would be an
  error that row-level security cannot hide. A separate column, unique per
  organization, matches `visits.client_id` (decision 0090).
- **New random links on a booking resend.** The first answer's links are
  already in the confirmation email. Replacing them would break that email.
- **Matching a resend by its content (same email and time).** Two real
  bookings can look the same. Only the page knows that a request is a resend.
- **A retry in the page, a longer timeout, or a sleep.** None of these
  changes what the server does when the same request arrives twice.

## Tests

- API: two identical paper-sheet adds sent at once, with and without the
  bucket, make one sheet and one audit entry. Both are answered "recorded"
  with the same id. A later resend, also with a new upload, gets the same
  sheet back (`test/api/paper-sheets.test.ts`).
- API: two identical bookings sent at once, at a site with two doors, make one
  booking and one email. A later resend gets the same code and links, and the
  links work (`test/api/scheduling.test.ts`).
- Browser: the first send is recorded but its answer is lost. The retry
  ("Not saved", then the same file picked again; or Book tapped again) sends
  the same id, and one sheet or one booking is listed
  (`e2e/paper-sheets.spec.ts`, `e2e/scheduling.spec.ts`).
