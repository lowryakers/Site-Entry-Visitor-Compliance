# 0097 Request a feature

**Status: Accepted (owner, December 17, 2026)**, as PR 2 of the "five approved
features" brief. No migration.

**Problem:** a staff member who thinks "this would be easier if..." has no
quick way to say so. Help (0085) is an email they write themselves, which is
more than an idea is worth to most people on a floor.

**Decided:**

- **Where.** A "Request a feature" button inside the Help panel, beside "Email
  hello@entrisa.com" and Close, for every signed-in role (owner, admin, staff).
  Not in the header: at 390 px the header row already holds the logo, the
  language toggle, Help and Sign out, and "Sugerir una mejora" beside "Cerrar
  sesión" does not fit without the row wrapping or scrolling. Help is where a
  staff member already goes to tell Entrisa something. One more tap than a
  header button; no new screen.
- **The dialog.** A native modal `<dialog>` labelled by its heading, with one
  box ("What would make Entrisa easier for your floor?"), Send and Cancel, and
  nothing else: no category, rating or email field (we know who sent it).
  Focus goes to the box on open and wraps inside while open; Escape and Cancel
  close it; focus returns to the button that opened it. Empty text is refused
  on Send, text over 2,000 characters (trimmed) is flagged as soon as it is
  over, both in plain words. A failed send keeps the text and says what
  happened and what to do (no connection, too many in a minute, the site's day
  is used up, signed out, or our fault, with hello@entrisa.com as the way
  round). After Send the dialog closes and the panel says "Thanks, we read
  every one." in a status region.
- **Sending.** `POST /api/staff/feature-requests`, a user route for any role,
  same-origin like every change. Limits: 3 a minute per address
  (`config.rateLimit`), and 10 a rolling day per site (`FEATURE_REQUESTS_PER_DAY`),
  checked under a per-site advisory lock so requests sent together cannot pass
  it. Each queues one `feature_request` email to `COMPANY.email`, in English:
  the site's name (one line in the subject), the sender's name, email and role,
  the page (path and hash, as Help sends it, or "not given" if it is not a
  path) and their text.
- **Kept nowhere else.** No table. The text is in the queued email's data and
  goes with it (sent or failed emails are deleted after 90 days, 0011 and its
  successors). The audit log gets `feature_request.sent` with the user as actor
  and empty data: no text, no page. The day's cap counts those entries.
- **Not built:** a list of requests in the app, voting, status, release notes,
  a "What's new" drawer. Replies go by email from the inbox.

**Consequences:** a site can send at most 10 a day; a busy site that hits it
is told to send the rest tomorrow or by email. The rate limit is in memory per
instance, like every other (docs/architecture.md). The Spanish strings need a
native read.
