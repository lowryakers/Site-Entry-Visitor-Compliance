# 0026 The staff app's look, and who sees billing

**Decided:**

- **The signed-in app looks like Entrisa**, as a calm work tool rather than a
  marketing page. It has the public site's tokens (decision 0024) with the same
  values and parallel names in `apps/web/src/styles/app.css`: the teal accent
  `#036E7E`, deep ink, the warm paper page, white cards with a 20px radius and
  thin warm lines, and Fraunces for page and card headings. The Entrisa logo
  leads the header, with the customer's site name beside it, quieter. There are
  no hero blocks, gradients or marketing copy.
- **The accent is the one global change.** A site with no brand colour of its
  own now gets Entrisa's teal on the visitor check-in, the pass and the
  account screens, where it used to get `#0F766E`. A site that set a brand
  colour keeps its colour, its outline rule and its header bar. Only Entrisa's
  own accent links and text on those screens change, such as "More details
  (optional)". Everything else (ink, page, lines, headings) applies inside the
  staff app only; the check-in keeps its white page.
- **Fraunces is the public site's roman file**, declared once in the app's CSS
  and not preloaded. A visitor's phone at the gate never renders a staff
  heading, so it never downloads the font.
- **States say what is, and the one thing to do next.** A site that is not
  live yet gets a calm amber setup notice, not a red alert. Red is kept for
  real problems: expired insurance, a failed load, a lapsed subscription
  (firmer amber there, not alarm red), and the roll-call button.
- **The roll-call button** stays a link, in the same place, for every role
  (0018). It is solid red when anyone is on site, and also while the list is
  loading or if it failed to load, since not knowing is treated as an
  emergency. It is outlined in red only when the list has loaded and is empty.
- **Saves wait for a change** and say so: "No changes", then "Saved". This
  includes publishing an agreement, since the same words again would make a
  revision nobody needed to sign.

**Who sees billing.** This supersedes 0022's sentence "Admins and staff see the
plan and trial dates, not the controls" for staff only; 0022 otherwise stands.

| Role  | Billing tab and page                                  | What `GET /api/billing` returns                                                      |
| ----- | ----------------------------------------------------- | ------------------------------------------------------------------------------------ |
| Owner | Yes: start the trial, the Stripe portal               | Everything                                                                           |
| Admin | Yes, read-only: plan and dates, "only the owner can…" | Everything                                                                           |
| Staff | No: the tab is hidden, and `/billing` goes to On site | Status, whether the QR code is live, trial offered, deletion date; no plan, no dates |

- **Staff still see whether the site is live, and the subscription's status**
  (for example "trialing" or "canceled") and the deletion date. Each screen
  needs to know whether the QR code works, and the lapsed banner and
  "download your records" need the rest. So staff can tell a site is on a
  trial; they do not see the plan, the trial's end or the billing dates. The
  owner accepted this on December 8, 2026.
- **Only an owner is offered the trial.** Everyone else, admins included, reads
  "Not live yet. Ask your site's owner to start the trial." on the QR page and
  in the first-run checklist (an admin cannot start it either, 0022), and "Ask
  your site's owner to switch it back on." on the lapsed banner.
- The server enforces the same split: checkout and the portal answer 403 to
  admins and staff (tested for both), and the staff read is tested.

**Rejected:** hiding billing state from staff entirely (the not-live notice
and the lapsed banner would have nothing to go on); a separate staff-only
endpoint for "is the QR code live" (a second source of the same fact);
preloading the font in `index.html` (every visitor would download it).

**Later:** one link colour in the email template (`apps/api/src/email/html.ts`)
still uses the old accent; it follows when emails are next touched. The public
site already uses the new teal (0024).
