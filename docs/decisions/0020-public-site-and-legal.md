# 0020 The public website and the legal documents

**Decided:**

- **One service serves both addresses.** entrisa.com (the public site) and
  app.entrisa.com (the app, `PUBLIC_URL`) are two custom domains on the same
  Railway service. No second deployment, no static host. The front page and
  legal pages are rendered on the server as plain HTML with no JavaScript, so
  they read the same to a person, a search engine and Stripe's reviewer.
- **App pages always live at the app's address.** `/signup`, `/login`,
  `/auth/…`, `/app/…` and visitors' `/e/…` links opened at any other address
  are redirected (308) to `PUBLIC_URL`, so sign-in cookies and the same-origin
  rule (decision 0009) only ever see one origin. The public pages answer at
  every address; "Start free trial" links to `PUBLIC_URL/signup`.
- **What a payment processor checks is tested on every build:** business name
  and place (Clinker Software LLC, Vineyard, Utah), both prices with the trial,
  the support email, and refund and cancellation terms, both on the front page
  and in the Terms.
- **Legal documents are versioned files**: `legal/<terms|privacy|dpa>/<version>.md`,
  with the versions in force in `packages/shared/src/legal.ts`. Any change
  (the owner's, or a legal review's if one is ever done) arrives as a new version file plus a one-line change there; old versions
  stay, so what someone accepted can always be shown.
- **Acceptance is recorded at sign-up**: the Terms and Privacy versions the form
  showed, the user and the time, in an append-only table. The form sends the
  versions it linked to; the server refuses a mismatch (the same rule as signed
  agreements' wording). The wording sits next to the "Start" button: starting is
  agreeing, with no extra checkbox (decision 0012). If a checkbox is ever
  wanted, it is one field.
- `/health` answers like `/api/health` (200 with the database checked, else 503)
  at a short address for an uptime monitor.

**Rejected:** a separate static site (a second deploy and another place for
prices to drift); rendering the public pages in the React app (invisible
without JavaScript, and they would load the app's code).

**Later:** a Spanish front page; marking the documents final, an owner decision
(a new version, without "draft").

**See also:** 0030 adds one small external script to the public pages, which
only closes the phone menu; without JavaScript they read and work as decided
here.
