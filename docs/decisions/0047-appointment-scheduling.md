# 0047 Appointment scheduling for deliveries, pickups and visits

**Status: Proposed.** For the owner to accept. It ships switched off, and stays
off for every customer until this record is accepted and the privacy policy
update below is published.

**Problem:** carriers and visitors call or email to arrange a time, and the dock
finds out who is coming when the truck is at the gate. Sites want a link they can
send that books a time, tells the carrier where to go, and makes the check-in at
the gate shorter. It must be simpler than a general-purpose calendar tool: one
link, three taps, no account for the person booking.

**Decided:**

- **Two switches, both off.** `SCHEDULING_ENABLED` (server-wide, default off)
  and each site's "Take bookings" (`booking_settings.enabled`, default false).
  With the server switch off, every booking route and the staff Schedule answer
  404, `/book` and `/bookings` are the ordinary not-found page, the session says
  scheduling is unavailable and the Setup section, nav item and visitor-flow
  code field do not show. With the site switch off, its links answer 404.
- **One site per account for now.** Settings and bookings belong to the
  account's first site, as every account has one today. The tables carry
  `location_id`, so more sites need no migration.
- **Booking in three steps, no account:** kind (delivery, pickup or visit; a
  kind with length 0 is not offered), a time from the next 14 days, then name,
  company, email and an optional PO or reference. The confirmation shows a
  six-character code (no 0, O, 1, I or L), the check-in QR code and two links,
  and the same is emailed.
- **Slots** run on a 30-minute grid from opening time, in the site's time zone
  (daylight-saving safe: a time that does not exist that day is skipped). A
  slot is offered when it is after the minimum notice, ends by closing time and
  a door is free for its whole length. Deliveries and pickups use a door;
  visits do not.
- **No double booking.** A booking locks the site's settings row
  (`SELECT … FOR UPDATE`) and rechecks the slot under the lock, so ten
  simultaneous requests for one door give one booking and nine "That time was
  just taken" (tested).
- **Two links, two powers.** The manage link (the booker's) can reschedule and
  cancel. The details link can be forwarded to the carrier: it adds the driver's
  name and phone, the trailer number and up to three bill-of-lading files, and
  pre-fills check-in. It cannot cancel or reschedule. Only SHA-256 hashes of the
  tokens are stored, so a later email cannot repeat the links; it says the links
  in the first email still work. Both links stop working at arrival, cancel,
  no-show or 12 hours after the slot. They are resolved by two
  `SECURITY DEFINER` functions owned by `app_resolver`
  (`resolve_booking_page`, `resolve_booking_token`), listed in the invariant.
- **Approval is optional.** With "Approve each booking before it's confirmed"
  on, a booking is `requested`, holds its door, and the site's owners and admins
  get an email. Approve confirms it; decline cancels it and emails the booker.
- **Check-in attaches a booking, never requires one.** Nothing at the gate is
  blocked by a missing booking or missing details. A visit is linked to today's
  open booking, first by the details link it was opened from, then by the code
  typed on the details step, then by the same company name (the booking closest
  to now). The visit's own rules (screening, agreements, documents) apply
  unchanged.
- **Staff Schedule** (`/app/schedule`, nav item after On site while the site
  takes bookings): one day at a time, with time, kind, status in words, company
  and booker, driver details or "Driver details pending", door, bill of lading,
  a link to the visit, and Arrived, No-show, Cancel, Approve and Decline. Staff
  of any role can act on the day; owners and admins change the settings.
- **Abuse limits as elsewhere (as in #53):** per-address rate limits on
  every public route, 3 bookings an hour and 10 a day per email, names,
  companies, references, driver names and trailer numbers refuse web
  addresses, emails link only to our own origin, and bills of lading count
  toward the site's daily upload cap. Bills of lading are served with the same
  sandboxed headers as visitor documents.
- **Retention.** A booking that never became a visit is deleted 90 days after
  its slot. One linked to a visit is kept for the site's retention period, like
  the visit, then purged by the nightly job; deleting an organization removes
  its bookings and files. Bills of lading are append-only.
- **Separate page bundle.** The booking pages are their own lazily loaded chunk
  with their own string catalogue, so the visitor check-in does not grow.

**Rejected:**

- **Required booking at the gate.** A driver without a booking is still let in;
  the site decides at the gate, not the software.
- **Accounts for carriers.** A link and a code are enough for one appointment.
- **Free-form time slots or per-door calendars.** Doors are a count; staff
  assign the door on the day.
- **Storing the tokens to resend them.** Hashes only, as for every other link.

**Privacy policy (pending, owner's decision).** Booking collects the booker's
name, company and email, and optionally a driver's name and phone, a trailer
number and bills of lading. The current privacy policy does not mention them.
An updated policy is a separate owner decision and must be published before
either switch is turned on for any customer. This change does not touch
`legal/`.

**Later (not in this change):** client access codes, reports, a calendar feed
(.ics), webhooks, day-before reminders, SMS.

**Rollback:** migration 0019 is forward only, like every migration here. To undo
it, a later migration would drop the three tables and the two functions and
restore the previous purge function; no code before this one reads them. Turning
`SCHEDULING_ENABLED` off hides the feature without touching data.
