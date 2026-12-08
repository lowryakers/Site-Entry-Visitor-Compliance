# 0025 Employee headcount: read-only presence

**Status: proposed.** Waiting on Lowry for the open questions at the end, and on
the attorney before any real customer turns it on. Builds on 0018 (roll call),
which it extends without changing; its "Later: staff and employees on the list"
is this.

**Decided:**

- **What it is.** "On site now" and the evacuation roll call show the full
  headcount: visitors and employees. For employees Entrisa records one fact,
  _this person is on site now_, from three sources feeding one presence model:
  the employee's own QR check-in and check-out, a supervisor's roster, and a
  read-only time-clock feed.
- **What it is not.** Not a time clock. No hours, timesheets, payroll exports,
  badge hardware, biometrics, geofencing or vendor integrations; nothing is
  ever sent to another system. Vendor adapters (UKG/Kronos, ADP, Paycom,
  Paylocity) come later and only translate punches into our feed's events.
- **Off by default, per location.** `locations.employee_headcount_enabled`,
  false until an owner or admin turns it on. Turning it on shows a short notice
  (EN/ES) that the customer is the controller of its employees' data and must
  tell its employees; the change is audit-logged. While it is off, every
  employee route refuses, every list is empty, the feed rejects tokens and the
  jobs skip the site. The ten-minute setup eval (0012) does not change: the
  feature sits entirely outside that flow.
- **Where it lives.** Setup → Employees, next to Your team and Hosts (no new
  top-level page, 0022). Owners and admins manage the directory, rosters, feed
  tokens and the switch; staff see the directory and presence and can end a
  presence by hand; nobody below admin sees a token.

**Data** (migration `0015_employee_headcount.sql`; every table a tenant table
with `org_id`, RLS and composite foreign keys, a factory, `schema.gen.ts`):

- `locations` gains `employee_headcount_enabled boolean NOT NULL DEFAULT false`
  and `employee_expiry_hours int NOT NULL DEFAULT 14 CHECK (BETWEEN 4 AND 24)`.
- `employees`, the directory: `name` (1–160), optional `employee_ref` (the
  site's employee ID, unique per location ignoring case), optional
  `department`, `active`, `created_at`. Removed employees stay inactive while a
  roll-call snapshot still names them (the `hosts` pattern). **Nothing else:**
  no contact details, date of birth, government ID, pay, hours or photo. An
  invariant test fails if any employee table gains a column whose name looks
  like one of those, so adding one is a decision, not an edit.
- `employee_presence`: `employee_id`, `location_id`, `started_at`, `ended_at`,
  `ended_reason` (`left`, `expired`, `ended_by_staff`), `source` (`qr`,
  `roster`, `feed`), `source_detail` (the QR's or feed token's label, or the
  roster upload's time), `external_event_id`. A partial unique index allows
  one open row per employee.
- `employee_feed_tokens`: label, SHA-256 of the token (the token is shown once,
  `domain/tokens.ts`), `created_by`, `created_at`, `last_used_at`,
  `revoked_at`.
- `employee_feed_events`: one row per event received, unique on
  `(token_id, external_event_id)`, with the type, the employee reference as
  sent, `occurred_at`, and the outcome (`applied`, `duplicate`, `no_change`,
  `unknown_employee`, `stale`). It is how replays are answered and how admins
  see "12 events could not be matched". **Operational, not evidence:** not
  append-only, purged after 90 days.
- `roll_call_employees (roll_call_id, employee_id)`: a **snapshot** at start of
  the name, department and source, so the drill record survives directory
  edits; `accounted_at` / `accounted_by` with the same CHECK as
  `roll_call_people`. `roll_call_people` keeps `visit_id` in its key and is not
  touched. A roll call started before this feature has no employee rows and
  renders as before.
- The employee QR is an `entry_points` row of a new kind, `'employee'` (the
  CHECK widens). It resolves through `app.resolve_entry_point` and
  `entryAuthenticator` as today, billing gate included. **That resolver does
  not look at the kind**, so the visitor routes must refuse an employee token
  and the employee routes must refuse a visitor one; a test proves both ways.
  The visitor poster, kiosk, `ensureKioskEntryPoint` and every list or count of
  entry points skip `'employee'`.

**Behaviour:**

- **On site now:** All / Visitors / Employees, each with its count, and a
  total. Visitor rows unchanged. Employee rows: name, department, source
  ("QR check-in", "Roster", "Time clock: <token label>") and since when. Staff
  can end one (audit-logged). The printable evacuation list includes employees
  and says which are which.
- **Roll call:** Start snapshots visitors and employees present at that moment.
  "n of total" counts both. Marks behave exactly as visitors' (first mark
  stands, kept on the phone and resent, undo while open, finished is final).
  Later arrivals are not added. History shows the total with employees. The
  existing roll-call tests pass unchanged.
- **Employee QR:** its own poster page, labelled "Employees", never the visitor
  poster. One screen, EN/ES, phone first: type your employee ID or name, tap
  "I'm here" or "I'm leaving". No screening, agreements or documents. "I'm
  here" while present changes nothing; "I'm leaving" while absent says so.
  Rate-limited. **It never lists, suggests or autocompletes a name**; a
  non-match gets one generic message. Matching: an exact employee ID (ignoring
  case and spaces); otherwise a full name, accepted only if exactly one active
  employee has it, else the page asks for the ID.
- **Roster:** upload a CSV (no file is stored): `name`, optional `employee_id`,
  optional `department`; header names matched loosely, UTF-8 BOM and Excel
  quoting tolerated, at most 1 MB and 2,000 rows. A preview shows what will
  change (matched, new to the directory, not matched) before **Apply** marks
  them present with `source = 'roster'`. Admins can also tick people present
  from the directory.
- **Expiry:** a nightly-and-hourly job ends presence open longer than the
  site's `employee_expiry_hours` as `expired`, which is never shown as the
  person leaving at that time (the visitors' rule). It runs as a reviewed
  `SECURITY DEFINER` function, `app.expire_employee_presence()`, owned by
  `app_resolver`, added to the definer-function list.

**The time-clock feed** (`docs/employee-feed.md`, with curl examples):

- `POST /api/feed/v1/events` with `Authorization: Bearer <token>`. Body: one
  event `{ eventId, type: "in" | "out", employee: { id }, occurredAt? }`, or
  `{ events: [...] }` with at most 500. The reply gives each event's outcome.
- **A new route access level, `feed`.** `ROUTE_ACCESS` becomes
  `public | entry | user | feed`. Its authenticator hashes the bearer token and
  looks it up through a reviewed definer function,
  `app.resolve_feed_token(hash)`, the same shape as `resolve_entry_point`, then
  works inside `withTenant`. The same-origin check skips `feed` routes
  explicitly (a machine sends no Origin; the token is the proof, as the Stripe
  signature is for `signedWebhook`). Unknown, revoked and wrong-site tokens get
  one identical 401. Response schema, rate limit per token and per IP, and the
  billing gate as for entry routes: an inactive subscription accepts nothing.
  Listed in `test/invariants/routes.test.ts`.
- **Idempotent:** a repeated `(token, eventId)` returns the first outcome and
  changes nothing. "In" while present and "out" while absent are `no_change`,
  not errors.
- **Order:** `occurredAt` defaults to receipt time and is clamped: never in the
  future, and an event older than the site's expiry window is `stale`. An "out"
  older than the open presence's start does not end it; an "in" starts presence
  at its `occurredAt`.
- **Unknown employee IDs** are recorded, never used to create employees, and
  shown to admins as a count with the IDs, so the directory can be fixed.
- Tokens: owner or admin creates one (shown once, with a label), sees when each
  was last used, and revokes. Rotation is create new, then revoke old.

**Audit log.** `actor_type` stays `user | visitor | system | support`: no change
to an append-only table's CHECK. Self check-ins and feed events are `system`
entries with the source in `data`. Two consequences to accept knowingly:

- `system` entries are kept for good (0021, as decided December 7), so they
  **never carry an employee's name**, only the employee's id, which means
  nothing once the directory row is gone.
- **Not every check-in is an audit entry** (a change from the brief, see open
  question 9). Logged: directory changes, roster uploads (counts only), the
  switch, feed tokens created and revoked, a staff member ending someone's
  presence, roll calls with their totals (employees included), and each expiry
  run as one entry with a count. The presence rows themselves are the record of
  who was on site, and they go after 90 days.

**Retention** (extends 0021 in a new migration; 0011 and 0012 are not edited):

- Roll-call snapshots of employees follow the site's retention period, like
  the rest of the drill record.
- Presence rows and feed events are deleted 90 days after they end or arrive.
- The directory is kept while the site is active. A removed employee's row is
  deleted once no roll-call snapshot refers to it.
- `app.delete_organization()` already deletes from every table in `public`; the
  tenancy test that fills every table proves the new ones go too.
- The cancelled-site export includes the directory as its own sheet.

**Privacy and the attorney.** Employee data is a new category: the Privacy
Policy and the DPA describe visitor data only. The legal texts and
`LEGAL_VERSIONS` are not edited here. `docs/attorney-employee-headcount.md`
sets out what is collected (name, optional employee ID, optional department,
presence times and source), where it is held, how long, who is controller
(the customer) and processor (us), the QR's limits, and the points the Privacy
Policy and DPA need. **The switch stays off for every real customer until the
attorney has added them.**

**Known risks, stated:**

- **Anyone holding the employee QR can claim to be an employee**: a visitor who
  photographs the poster could check someone in from the car park, or from
  home. The page reveals no names, but it proves nothing about who is typing.
  The source is shown on every row, and expiry ends stale presence.
- **A roster says who is scheduled, not who came in.** Someone who called in
  sick is "present" from the roster until expiry. In a real evacuation the
  warden would search for them. That is why the source is shown on the roll
  call and on the printed list (question 8).

**Rejected:** loosening `roll_call_people`'s key to hold employees (it would
change an evidence table's meaning; a separate table keeps old roll calls
untouched); an `employee` audit actor (a CHECK change on an append-only table
for no gain); creating employees from feed events (a typo in a middleware would
fill the directory); polling vendor APIs (push only, question 4); a time-clock
model with hours (not our product).

**Later:** vendor adapters; screening for employees, per site; more than one
location per organization (today each organization has one; "On site now" and
roll calls are organization-wide, and would gain a `location_id` then).

**Still open (recommendations; Lowry decides):**

1. **Screening for employees?** No: one tap, no questions. The plant's own
   health policy covers employees, and screening is built to stop visitors.
   Per-site screening later.
2. **Expiry hours:** a separate per-site setting, 14 by default, 4 to 24. Not
   the visitors' `auto_sign_out_hours` (12 by default), which suits a visit,
   not a 12-hour shift plus handover.
3. **Employees on the visitor poster?** No. A separate employee poster with its
   own revocable token.
4. **Feed push-only in v1?** Yes. No polling until a vendor adapter needs it.
5. **Price: recommended included in $39 per location** (0010: everything is
   included except texts and badges). **Pending Lowry.** No billing code either
   way.
6. **"Per site" means per location** for the switch, directory, tokens, expiry
   and the employee QR, with `org_id` on every row. As every organization has
   one location today, this changes nothing yet and is right when that changes.
7. **An unrecognised name or ID on the employee QR:** recommend **refuse**
   (generic message, try your employee ID or ask your supervisor), with no
   "unlisted" presence. Unlisted names let anyone with the QR put invented
   people on the roll call, and a warden would look for them during an
   evacuation. A site could switch unlisted check-ins on later if it asks.
8. **Roster-only people on a roll call:** included, marked "On roster" (not
   confirmed), so a warden knows the difference between "scanned in at 6:02"
   and "was on today's list".
9. **No audit entry per check-in** (a change from the brief): `system` entries
   are kept for good, so one per check-in would keep a permanent log of each
   employee's comings and goings, longer than the 90 days the presence rows
   themselves are kept. Presence rows are the record; the audit log records
   people managing the feature. If you want per-check-in audit entries, they
   need an expiry rule first.
