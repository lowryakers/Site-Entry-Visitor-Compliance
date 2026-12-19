# 0107 AEO site wins: /pricing, sameAs, real lastmod dates, /about and two buyer-question pages

**Status: Proposed (December 19, 2026).** PR A of the December 18 "AEO site
wins + Anthropic AI roadmap" brief. Builds on 0043 (search basics), 0051
(solution pages), 0052 (comparison pages) and 0054 (one page registry).
No migration.

## What the audit found

The December 18 OpenAEO audit found entrisa.com ready for AI crawlers (server
rendered, robots.txt open, sitemap, /llms.txt, JSON-LD on every page), with a
few small gaps:

- **/pricing was a 404.** People and AI tools guess that address.
- **The Organization had no `sameAs`**, so nothing tied entrisa.com to
  Entrisa's own listings on review sites.
- **Every sitemap URL carried the deploy date.** The sitemap wrote
  `page.lastmod ?? deployed`, and no row had a lastmod, so all 28 URLs said
  "changed today" on every deploy. Crawlers learn to ignore a lastmod like that.
- **No About page.** An unrelated iPhone ticket app at entrisa.app shares the
  name, and nothing on the site said which Entrisa this is.
- **Buyers' own wording had no page.** "Keep track of contractor certificates
  of insurance" and "who is on site during an evacuation" are how buyers ask;
  the solution pages answered them, but under other headings.
- **/llms.txt said "Entrisa beside Sign In App"** on the SwipedOn line, which
  never says the page is about SwipedOn.

## Decided

- **/pricing and /pricing/** answer `301` with `Location: /#pricing` (the
  query, if any, kept before the fragment) and no body, on every address the
  site answers. They are not pages: not in the registry, the sitemap or
  /llms.txt.
- **`sameAs`** on the Organization node (every page), from one list,
  `SAME_AS` in `src/site/pages.ts`:
  - https://www.g2.com/products/entrisa/reviews
  - https://www.capterra.com/p/10315570/Entrisa/
  - https://www.softwareadvice.com/product/823107-Entrisa/

  These are the profiles the audit confirmed as Entrisa's. `sameAs` says "this
  is the same entity", so an unverified profile is worse than none: it can tie
  Entrisa to someone else's page. **GetApp** is left out: the audit confirmed
  only getapp.ca and getapp.co.uk, which redirect or vary by country; add it
  once its getapp.com address is confirmed. No LinkedIn, Crunchbase, Product
  Hunt, X or GitHub profile is verified, so none is listed. Adding one later is
  one line in `SAME_AS` and one in the test that types the list out.

- **lastmod is required** on every registry row (`PublicPage.lastmod` is no
  longer optional, so a row without one is a type error), and the sitemap
  writes it as it is, with no fallback.
  - **What it means:** the day what the page _says_ last changed: its title,
    description and the text of its `<main>`. The shared header and footer do
    not count (a footer link added for a new page does not change every page).
  - **How the dates were chosen:** for each page, `git blame -w -M -C` over the
    sources that make up that page (its own block of `solutions.ts` or
    `competitors.ts` plus the shared template text, the legal version file,
    and so on), ignoring comment-only and whitespace lines; then the newest
    commit was read to confirm it changed the page's words. A refactor that
    left the output the same (`tools/files.ts` on December 14) was ignored.
    Pages whose words change in this PR (the new pages, the front page's guides
    row, the six "(2026)" titles) get December 19.
  - **Kept honest by a lock:** `test/invariants/page-lastmod.json` holds each
    page's lastmod and a SHA-256 of its words. Changing a page's words without
    a newer lastmod fails, and so does moving a lastmod when the words did not
    change. Like the pack lock (0078), the failure prints the line to add. A
    deploy alone never moves a date. `/record` shows live totals, so its digits
    are left out of its hash.
- **/about** (product group, in the footer): what Entrisa is, what it includes,
  the price and trial, who makes it and how to reach us, all from `COMPANY`,
  `PRICES` and `TRIAL_DAYS`; and one plain name line: "Entrisa at entrisa.com
  is visitor and contractor sign-in software for plants and warehouses, made by
  Clinker Software LLC. It is not connected to the Entrisa ticket app for
  iPhone." No link to entrisa.app and no comment on it. Its WebPage node is an
  `AboutPage` with the Organization as `mainEntity` (a `layout()` option, so
  every other page is unchanged). English, with its Spanish waiting (0043).
- **Two buyer-question pages** on the solution template (0051), so they match
  and every template check covers them: **/contractor-coi-tracking** and
  **/emergency-roll-call**. The H1 is the buyer's question; the lead answers it
  in two sentences that name Entrisa and the monthly price; then the steps
  through screens that exist today, the related solution page, the FAQ (and its
  FAQPage data from the same words) and the trial. The COI page says the
  contractor types the expiration date and never suggests Entrisa reads it
  (certificate reading is not live). The roll call page promises no safety or
  compliance outcome: "your emergency plan decides the rest."
- **The year in comparison titles.** The four alternative pages, /compare and
  the cost guide say "(2026)". The year is not typed: it is the year the
  page's prices were checked (`checkedOn`, the matrix's `checked_on`, the
  newest price in the cost guide), so the title says how current the prices
  are and moves only when they are checked again. The cost guide's and the
  matrix's text pairs must carry the same placeholders in both languages, so
  the Spanish titles gained "({year})" too; the Spanish matrix title was
  shortened to fit 60 characters ("Comparativa de registro de visitantes
  (2026)", for a native read).
- **The SwipedOn line in /llms.txt** reads "SwipedOn (now part of Sign In App):
  dated, sourced prices for one site", from an optional `llmsSummary` on the
  competitor, used only there. No page's words change.

## Rejected

- **A /pricing page of its own.** The front page's pricing section is the one
  place prices are written out; a second page would drift.
- **Listing every directory profile found by search.** Only confirmed ones.
- **lastmod from file modification times or the build.** A checkout or a build
  touches every file; only the page's words should move its date.
- **Hashing the whole HTML for the lock.** Footer links, the demo switch and
  asset versions would move every page's date for no change in what it says.
