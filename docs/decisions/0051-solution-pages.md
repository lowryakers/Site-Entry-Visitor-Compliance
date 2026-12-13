# 0051 Solution pages: six pages for the problems buyers search

**Status: Proposed.** For the owner to accept with PR A ("Solution pages").

**Problem:** the public site has one front page for every kind of buyer. A
quality manager searching "food plant visitor sign-in", a safety lead searching
"contractor sign-in app" and a dock supervisor searching "truck driver check-in"
all land on the same general page, or on a competitor's page written for
their search. Each needs a page that answers their problem in their words,
and that says only what Entrisa does today.

**Decided:**

- **One template, six pages**, in `apps/api/src/site/solutions.ts`, rendered on
  the server through `layout()` like every public page (decisions 0020, 0034):
  readable with no JavaScript, the menu's script only, styles through
  `layout()`'s style argument, CSP unchanged (`script-src 'self'`).

  | Path                                    | For                                       |
  | --------------------------------------- | ----------------------------------------- |
  | `/food-plant-visitor-sign-in`           | food, beverage and supplement plants      |
  | `/visitor-management-for-manufacturing` | manufacturing plants                      |
  | `/contractor-sign-in`                   | contractors and certificates of insurance |
  | `/warehouse-driver-check-in`            | warehouses and truck drivers              |
  | `/digital-visitor-log`                  | sites replacing a paper visitor book      |
  | `/dock-scheduling`                      | dock appointment booking (decision 0047)  |

- **Each page, the same parts in the same order:** a breadcrumb, one H1, a
  two-sentence lead, "What happens at your gate" (four steps naming the
  screens a site really sees), one figure from the Quickstart or the video's
  poster captioned "Sample data", a "Watch the 1-minute video" link to the
  front page's player (no player and no video script here), "What you get"
  (five to seven lines), "Price", three to five questions in the front page's
  `<details class="faq">` markup, and "Start free trial" (plus "Try the live
  demo" while `DEMO_ENABLED`).
- **Structured data:** one JSON-LD block per page: a `BreadcrumbList`, the
  shared `SoftwareApplication` (PR D's helper) and a `FAQPage` built from the
  same array the page shows. No ratings or reviews.
- **Numbers come from the code that decides them.** Prices and the trial from
  `PRICES` and `TRIAL_DAYS`; the certificate reminder from
  `DOCUMENT_REMINDER_DAYS`; the booking window and grid from `HORIZON_DAYS`
  and `STEP_MINUTES`. A test fails if `solutions.ts` types a price or "14".
- **Claims.** Every line is in docs/brief.md's "What it does today" or a
  decision record. The food page says Entrisa "helps you keep the visitor
  records SQF auditors ask for" and links FDA's personnel rule (21 CFR 117.10,
  eCFR) as the source its health questions are written around; it describes
  what Entrisa records, not what a standard requires, and quotes no SQF clause.
  A test keeps the banned phrases (certified, compliant with, audit-proof and
  the rest) off all six pages, their data and their Spanish.
- **The dock page follows the scheduling switch.** While `SCHEDULING_ENABLED`
  is off, `/dock-scheduling` answers the site's ordinary 404 page and is not in
  the sitemap; the warehouse page's booking paragraph is not shown. Its
  registry row is apart (`SCHEDULING_PAGES`), so `PUBLIC_PAGES` lists only
  pages that always exist. The page says plainly what it is not: no carrier
  portal network, no yard management, no integrations.
- **Sign-up links say where they came from:** every Start free trial on a
  solution page, the header's included, goes to `{app}/signup?from={slug}`.
  The sign-up page reads nothing from its address and sends nothing from it
  (a browser test checks storage and the sign-up request). The API's request
  log records the address of every request as before, query included.
- **English only, Spanish waiting** (decision 0043). Every string is an
  `{ en, es }` pair; a test keeps each pair whole, with the same tags in both.
  Each Spanish block is marked `// es: needs a native read`.
- **Rate-limited** like `/try` (60 a minute per address), and listed in the
  routes invariant.

**Rejected:**

- **A page per industry pack generated from the pack files.** Packs hold the
  visitor's words, not a buyer's; the pages would read like settings.
- **Embedding the video on each page.** It would add the player's script to
  six more pages; the front page has it, one tap away.
- **Comparison claims about named competitors.** Not on these pages.

**Rollback:** delete the six routes and rows; nothing else reads them.
