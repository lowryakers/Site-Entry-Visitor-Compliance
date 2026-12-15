# 0085 Staff emails and Help

**Status: Accepted (owner, December 14, 2026)**, as PR-P of the December 14
build plan. Migration 0041.

**Problem:** when the email telling a host their visitor arrived does not go
through, nobody knows: the visitor waits at the gate and the outbox keeps the
error to itself. Owners have no regular sign that the system is being used, and
some want the day's sign-ins in an inbox. A staff member who gets stuck has no
obvious way to ask for help, and support has nothing to find the failure by.

**Decided:**

- **A host alert that did not go through.** "Did not go through" is the
  outbox's own result: the provider refused the send (`last_error` set, not
  sent), whether it is still being retried or was given up on after its fifth
  attempt (0003). Nothing else is read: no provider webhook is added, and a
  bounce the provider learns of after accepting the email is not seen (bounces
  are not reported to us today; see "Consequences").
  - **Hosts** (Setup) shows a red line under a host whose newest alert, to its
    current address, did not go through. Correcting the address clears it (the
    new address has no failed alert), and so does the next alert that goes
    through.
  - **On site** shows a red line on the visit whose own alert did not go
    through: "Luz Ortega wasn't told: the alert email didn't go through." The
    outbox row now records the visit (`outbound_emails.visit_id`, set on
    `visitor_arrived`; no foreign key, because the outbox and visits are purged
    on their own schedules). Everyone on the team sees it, since whoever is at
    the gate is the one who can go and find the host.
  - **The owners are emailed** (`host_alert_failed`) once an alert is given up
    on, within the hour: each host's name and address, and a link to Setup,
    Hosts. One email per site per run listing every host given up on since the
    last; each failed alert is told once (`staff_email_runs`, kind
    `alert_failed`, keyed by the outbox id). Not on the first refused attempt:
    a provider outage would otherwise email every owner about every host, and
    the note already shows during retries. Its last line says how it stops:
    fix or remove the host in Setup, Hosts.
- **The weekly line** (`weekly_summary`), to every owner (not admins, staff
  or the Entrisa helper), each Monday from 07:00 in the site's time zone (its
  first location's): "Acme Foods, week of December 7: 42 sign-ins, 30 host
  alerts sent, 2 failed." Sign-ins are visits signed in Monday to Sunday;
  alerts are `visitor_arrived` and `visitor_stopped` emails queued that week,
  sent or given up on. On by default; an owner turns it off on Setup, Emails,
  and the email's last line says so with a link. Not sent for a week before
  the site existed.
- **The week's records seals in the weekly email** (owner, December 14, 2026;
  decision 0082 makes them nightly). Under the one line, each sealed day of the
  week, oldest first: its date and its whole SHA-256, from `sealsForWeek`. A
  week with no sealed day says so in one line. The hourly job seals any day
  still due before it writes the weekly email, so Sunday is in it. The packet
  cover and the auditor's page say again that the owners get the week's seals
  by email each Monday, unless they turn the weekly email off.
- **The daily on-site log** (`daily_log`), off until an owner types an address
  on Setup, Emails. Each morning from 06:00 in the site's time zone, the day
  before's visits, in order: time in, time out ("still signed in", or "closed
  automatically" with the time), name, company, visitor type, host, and the
  location where the day had more than one. **Never** a screening answer, a
  phone number, a visitor's email, a document, or a signature (decision 0021).
  A day with no sign-ins sends nothing (Setup says so).
  - **The address leaves the account.** It may be anyone's: a shared gate
    inbox, a corporate safety address. So it is the owner's alone (admins,
    staff and the helper get 403 on read and write), it is shown in full on
    Setup while the log is on, and every change writes an audit entry
    (`staff_emails.updated`) with the new address and the one before it. The
    email's last line tells the reader an owner set it up and to ask them to
    change it in Setup, Emails; the reader cannot turn it off themselves.
  - Changing the address is "Stop the daily log", then type a new one: two
    taps, and no field that silently overwrites where names go.
- **Settings** live in `staff_email_settings` (one row per site, written on the
  first save; no row reads as weekly on, no log, English). The emails are
  written in the language of the screen the owner saved from (a pre-fill, not
  a field). `GET` and `PUT /api/staff/email-settings`, owners only.
- **Each email once.** `staff_email_runs (org_id, kind, key)` is written in the
  same transaction as the email it stands for: the week's Monday, the day, or
  the failed alert's outbox id. Two instances running the job queue one email.
  Rows older than 90 days are deleted by the job.
- **One new cross-tenant function**, `app.staff_emails_due(p_now)` (`SECURITY
DEFINER`, owned by `app_resolver`, listed in the definer-functions test),
  hourly from `jobs.ts`. It answers only which site has which email due, with
  a key and the site's time zone: never a name, an address or a count. Each
  email is then built inside that site's own `withTenant` transaction. It
  takes the time as a parameter so the tests can move it. The demo site is
  never one of them.
- **Help in the staff header**, beside the language and sign-out buttons, on
  every staff screen. It opens a small panel: "Email us. We reply within 1
  business day, Utah time. Weekends are not covered.", the last error's code
  if there was one, and a link that opens an email to `COMPANY.email`
  (hello@entrisa.com, from `@app/shared/legal`, never typed in) with the
  subject "Help with <site>" and a body that already holds the site, the page
  and the last error's code. Close returns focus to Help.
- **Error codes.** Every error the API answers now carries the request's id
  (`error.id` in the shared `ErrorResponse`), the same id the server's log
  carries as `reqId`. Ids are random (8 characters, base64url) instead of
  Fastify's per-process counter, so one id finds one request across restarts
  and instances. The web app keeps the last one it was sent (in memory, never
  stored) for Help.

- **Links into the app go somewhere real.** The setup-help email (0074) linked
  to `/setup#team`, outside the staff app; it now links to `/app/setup#team`.
  A new invariant (`test/invariants/app-links.test.ts`) reads every
  `new URL('/…')` in the API's source and checks it against the routes the web
  app declares: a top-level route, a staff route under `/app`, and a real
  Setup section for `/app/setup#…`. Links added later are covered.

**Rejected:** a provider webhook for bounces (out of scope for this change);
emailing owners on the first refused attempt; a daily log every day including
empty ones; a weekly email to admins; letting admins set the daily address; a
separate language field for these emails; Help as a bare `mailto:` link with
the reply time only inside the email; a support form or chat.

**Consequences:**

- A host address that the provider accepts and later bounces still looks fine
  here: an email API usually accepts a well-formed address and reports the
  bounce afterwards. Catching those needs the provider's bounce webhook, which
  would be a new public route and a decision of its own.
- Every error body is 1 field longer. Tests that compared an error body
  exactly now expect the id.
- Initial JavaScript grows by about 0.1 KB (keeping the last error's id in
  `api.ts`); the Help panel and the Emails section load with the staff app.
- Spanish strings added here are marked "needs a native read".
