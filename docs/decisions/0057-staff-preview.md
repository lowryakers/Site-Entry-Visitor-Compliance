# 0057 Preview the visitor sign-in before the trial (staff only, nothing saved)

**Status: Proposed.** For the owner to accept.

**Problem:** Getting started ends with "Test it: scan the poster and sign in as a
visitor". Where billing is on, that step can't work until the trial (and the
card) is in, because the QR code answers "not active" until then (decision
0011). So owners decide whether to pay before they have seen what their visitors
will see.

**Decided:**

- **Where it starts.** A "Preview what visitors see" link on "Your site is
  ready", below the numbered steps and not one of them, so the ten-minute
  setup's budgets (decision 0012) don't change. Also on the QR page, beside each
  QR code. Both go to `/app/preview/{entryPointId}`. Only owners and admins see
  the link or can open the page, because they are the ones who set the site up.
- **The real screens.** The visitor's own `EntryPage` runs in preview mode, with
  the site's real visitor types, questions (conditional ones included),
  agreements, hosts, welcome line, logo and brand color, in English or Spanish.
  A banner at the top of every screen says "Preview: nothing is saved", with a
  link to close the preview. It is announced once, like the demo's banner
  (0049). It stays on top while the page scrolls, each step starts at the top of
  the page, and the page's scroll padding keeps keyboard focus clear of the
  banner (WCAG 2.4.11). A failed screening answer shows the site's own stop
  message. The flow ends on the pass the visitor would get, marked PREVIEW,
  with no sign-out button and a note that nothing was saved.
- **Reached by a staff session, not the QR token.** Two `user` routes for owners
  and admins: `GET /api/staff/preview/:entryPointId` (the same entry config a
  phone gets, built by the same `loadEntryConfig`) and
  `POST /api/staff/preview/:entryPointId/visits`. They are covered, like every
  staff route, by the routes invariant: they need a session and must come from
  the same origin. Row-level security makes another site's entry point a 404.
  Billing isn't checked, because these routes don't go through the QR
  authenticator. The public QR routes, their rate limits and the demo's caps are
  never called.
- **Nothing is written.** `previewSignIn` runs the same checks as `signIn`, in
  the same order and through the same functions (`offeredType`,
  `checkAnswers`, `stopMessage`, `checkSignatures`), then builds the pass in
  memory. There is no person, visit, signature, reuse, document, host email,
  returning token or audit entry. Both routes run in a read-only transaction
  (`SET TRANSACTION READ ONLY`), so a write added later fails instead of being
  saved. The API test hashes every table in every schema before and after a
  full preview walk (every type, both languages, a stop for each screening
  question, a host chosen) and expects no difference. Nothing is kept on the
  phone either: no pass, remembered details, document tokens or returning
  token.
- **No files.** On a document step, the preview says the visitor would add the
  file there and goes on without one, the way the demo does. The request
  contract (`PreviewSignInRequest`) has no field for documents, a returning
  phone or a booking, and the API refuses one that is sent anyway. This means
  the site's rule for missing or expired documents is not applied in a
  preview. A site that blocks missing documents would stop a real visitor who
  had none; the preview carries on.

**Rejected:**

- _Running the real sign-in and rolling back._ It would write rows and then undo
  them: triggers fire, sequences move, and any side effect outside the
  transaction (the "email now" nudge, the demo's caps) would leak. "Nothing
  written" should be true by construction, not cleaned up afterwards.
- _The QR link with a preview flag._ The entry authenticator would then skip
  billing for a request that carries only a token. That widens the public
  surface to save one route.

**Not included:** the kiosk ending. A preview of a tablet link (not linked from
either screen) ends the way a kiosk does, on its "you're signed in" screen,
rather than on a pass.
