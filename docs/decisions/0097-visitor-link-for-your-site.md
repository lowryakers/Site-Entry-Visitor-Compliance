# 0097 "Visitor sign-in by Entrisa" leads to /for-your-site, counted

**Status: Proposed.** For the owner to accept (PR A of the referral and sharing
plan). Changes decision 0055 in three places and keeps the rest of it. Uses the
growth schema of decision 0023 and the page registry of decision 0054.

**Problem:** the line under the check-in and the pass (decision 0055) sends a
curious visitor to the front page, which is written for a buyer who searched,
not for someone who just signed in at a gate. We also cannot tell whether
anyone follows it. And its 24px target is small for a thumb.

**Decided:**

- **The label is unchanged.** "Visitor sign-in by Entrisa" (es: "Registro de
  visitantes con Entrisa"), with "(opens in a new tab)" for screen readers.
  Lowry decided on December 16, 2026 not to rename it.
- **A 44px target or more.** The link is `--spacing-touch` tall and wide (48px
  on a phone, 56px on a tablet), up from 24px. Lowry approved this on
  December 16, 2026, following Apple's Human Interface Guidelines. The text stays
  small, muted and underlined, and the 32px gap above it stays, so it is never
  tapped in place of Continue or Sign out.
- **It leads to `/for-your-site`, through a count on the app's own address.**
  The link is `/r/site-link/check-in` (or `visitor-pass`). That route adds one
  to the count for its place and the day (UTC), then answers 302 to
  `https://entrisa.com/for-your-site?utm_source=entrisa-app&utm_medium=referral&utm_campaign=check-in`
  (or `visitor-pass`), built from `COMPANY.website`. Any other place is 404.
  A count that cannot be written is let go: the person is sent on either way.
  A HEAD request (a link preview or prefetch) gets the same redirect and is not
  counted.
- **Counts, and nothing else.** `growth.site_link_clicks` holds `place`, `day`
  and `count`. No IP address, user agent, cookie, referrer, visitor, visit or
  site; the route reads none of them, ignores any query, and sets no cookie.
  It belongs to no customer, so it lives in `growth` beside the leads (decision
  0023), not in `public`, and the runtime role may add and read but not delete.
  A test holds its columns to exactly those three. Counts are read by SQL in
  dev and staging; there is no screen.
- **Rate-limited like the other public routes**, per address, in memory:
  20 a minute, then 429 without counting. A person follows the link once; a
  script cannot raise a day's count without bound. The counts are a rough
  signal, not a metric anyone is paid on.
- **Not in the request log** (Lowry's review, December 18, 2026). Every other
  request is logged with its method, path, host and the caller's address (IP).
  This route is `logLevel: 'silent'`, so Fastify writes neither its "incoming
  request" nor its "request completed" line, for any answer (302, 404, 429),
  and nothing about the request (address, user agent, path with the place) is
  logged. A count that fails to write is logged through the server's logger with
  the error only, never the request. This keeps the Privacy line "We do not
  record who tapped it." strictly true. A test captures the logger's output for
  every answer and finds no address, user agent or `/r/site-link` in it, and
  shows the same capture does hold another page's address.
- **The page.** `/for-your-site` is served like the other site pages, with the
  site's header and footer, in English. "Want this at your site?", a short
  pitch, the prices and trial, "Start a free trial" (`/signup?from=for-your-site`)
  and "See how it works" (`/quickstart`, which is always there; the demo is
  only while it is switched on). It says nothing about the site the person came
  from and nothing about referrals. It is a row in `NOINDEX_PAGES` in the
  registry: `<meta name="robots" content="noindex">` and `X-Robots-Tag:
noindex`, and in no list (not the sitemap, /llms.txt, the footer or the guides
  row).
- **Unchanged from 0055:** the same link for everyone, nothing about the
  visitor or the site in it, `target="_blank" rel="noopener"`, never on a kiosk,
  never printed, never on the poster, shown on the demo, and the per-site switch
  in Setup → Site look (on by default; owners and admins only). No plan logic.

**Rejected:**

- _Counting in the browser, or with a third-party analytics script._ It would
  run on a visitor's phone and could carry far more than a count.
- _Leaving the route in the request log, as every other route is._ The count
  would hold no address, but the log would, next to the path that says what was
  tapped.
- _Keeping the IP address to drop repeats._ The rate limit is enough for a rough
  signal, and a count that holds no address cannot leak one.
- _Counting per site._ It would tell Entrisa which site a visitor came from,
  which decision 0055 rules out.
- _A row in `PUBLIC_PAGES`._ That list is every page to index; a noindex page
  in it would be in the sitemap and /llms.txt. A separate list keeps every
  check on `PUBLIC_PAGES` true as written.
