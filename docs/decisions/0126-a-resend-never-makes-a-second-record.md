# 0126 A resend never makes a second record

**Status: Proposed (December 28, 2026; booking part revised after Lowry's
review the same day)**, a fix to adding a paper sheet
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
  picked. For a booking that is `resendKey`, made for the details being sent
  and kept until the booking is made. Changed details are another booking,
  with a new key. Both are random UUIDs. A booking's key must be a version 4
  UUID (version nibble 4, variant 8 to b). Any other key, the all-zero one
  included, is refused with 400. It is compared in lower case.
- **A resend gets the first record back, never a second.** A sheet resent
  with its id is answered `{ status: 'recorded', sheetId, sheets }` with the
  sheet already on record, whether the resend has the same upload or a new
  one. A booking resent with its key gets the same booking, with the same
  code and the same two links, under the rules below. Nothing more is added
  or sent: no audit entry and no email.
- **A booking's key alone never opens the booking.** With the key, the booking
  keeps a fingerprint of the request: one SHA-256, with no value stored, over
  these fields:
  - the booker's email, lowercased and trimmed;
  - the kind (delivery, pickup or visit: the booking's visitor type);
  - the start time, as an instant;
  - the booker's name and company;
  - the reference, if given.

  The language is left out: it only chooses the language of the email. A
  resend gets the booking back only when all of these hold. Otherwise it gets
  409 `resend_conflict`, with no booking, no code and no links:
  - the key and the fingerprint both match;
  - it comes less than 24 hours after the first request, by the server's
    clock;
  - the links worked out again match the hashes stored, so
    `BOOKING_LINK_SECRET` has not changed.

  The same key with other details is refused, and so is the same key from
  24 hours on. The key stays taken, so it cannot make a new booking either.
  The page then makes a new key.

- **Two identical requests at the same moment still make one record.** A
  sheet's id is held with a transaction-scoped advisory lock (as a kiosk's
  sign-in id is, decision 0090), and the unique index `paper_sheets_client`
  stands behind it. A booking is already made under its site's row lock
  (decision 0047). The resend is looked for under that lock, at that site,
  and the unique index `bookings_resend_key (org_id, location_id,
resend_key_hash)` stands behind it. The index is per site, like the lookup
  and like the confirmation code `(org_id, location_id, confirmation_code)`,
  because a booking page is one site's. The other choice, an organization-wide
  lookup, would hand one site's booking to another site's page. So the same
  key at two sites of one organization is a booking at each, not a 500. With
  the bucket on, when the
  other request recorded the sheet while this one was checking the file, this
  request's checked copy goes on the deletion list.
- **The booking's links can be shown again, and only their hashes are kept.**
  With a resend key, the manage and details tokens are HMAC-SHA256, under the
  server secret `BOOKING_LINK_SECRET`, of the resend key and the booking's id.
  Only the key's SHA-256 and the fingerprint are stored, beside the tokens'
  hashes as before. Neither the key, the links nor the secret is in the
  database. Without the secret the links cannot be worked out, even from the
  key, and a resend can show them again. Without a key, tokens are random as
  before.
- **`BOOKING_LINK_SECRET`** is at least 32 random characters
  (`openssl rand -base64 32`). It goes in `.env.example` with an empty
  placeholder. The server refuses to start in production without it: the
  same `NODE_ENV=production` check as the other production rules in
  `config.ts`. Outside production it may be unset, and the server then uses a
  fixed development value; tests use that value, or their own. It is never
  logged, and the configuration error names it, never its value. Changing it
  leaves the links already sent working. Only a resend sent before the change
  is refused, with 409. **It must be set on Railway before this deploys.**
- **Both fields are optional in the contract.** A page loaded before this
  change keeps working as before, without the guarantee. Both pages in this
  release always send them.

Migration 0066 adds `paper_sheets.client_id`, `bookings.resend_key_hash` and
`bookings.resend_fingerprint`, the last two set together or not at all. All
three are written once, with the rest of the row. No existing row changes, and
paper sheets stay append-only and sealed: the API's role still has no UPDATE
or DELETE on the table.

## Rejected

- **The client's id as the sheet's primary key.** Primary keys are unique
  across every organization. A collision with another site's row would be an
  error that row-level security cannot hide. A separate column, unique per
  organization, matches `visits.client_id` (decision 0090).
- **New random links on a booking resend.** The first answer's links are
  already in the confirmation email. Replacing them would break that email.
- **Matching a resend by its content alone (same email and time).** Two real
  bookings can look the same. Only the page knows that a request is a resend.
  The content is checked too, but only as the fingerprint beside the key.
- **Links worked out from the key alone** (this PR's first version). Anyone
  who held the key held the links. With the server's secret in the HMAC, the
  key alone is not enough. With the fingerprint, the same key with other
  details opens nothing.
- **A retry in the page, a longer timeout, or a sleep.** None of these
  changes what the server does when the same request arrives twice.

## Tests

- API: two identical paper-sheet adds sent at once, with and without the
  bucket, make one sheet and one audit entry. Both are answered "recorded"
  with the same id. A later resend, also with a new upload, gets the same
  sheet back (`test/api/paper-sheets.test.ts`).
- API (`test/api/scheduling.test.ts`):
  - Two identical bookings sent at once, at a site with two doors, make one
    booking and one email. A later resend gets the same code and links, and
    the links work.
  - The same key with another email, time, kind, name, company or reference
    gets 409 and no links.
  - The same key at 24 hours gets 409, one second before it the booking (a
    fixed clock).
  - The all-zero key, other non-v4 keys and the wrong variant get 400.
  - Another secret gives other links, and a server with another secret
    refuses the resend.
  - The same key at two sites of one organization is a booking at each,
    not a 500.
- Unit (`test/unit/config.test.ts`): production refuses to start without
  `BOOKING_LINK_SECRET` or with a short one, and the error never repeats the
  value.
- Browser: the first send is recorded but its answer is lost. The retry
  ("Not saved", then the same file picked again; or Book tapped again) sends
  the same id, and one sheet or one booking is listed
  (`e2e/paper-sheets.spec.ts`, `e2e/scheduling.spec.ts`).
