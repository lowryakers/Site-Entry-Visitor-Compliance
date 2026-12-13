# 0054 One page registry, footer link groups, structured data on every page

**Status: Proposed.** For the owner to accept.

**Problem:** the list of public pages lived in four places: `SITEMAP_PATHS`,
the `/llms.txt` text, the footer markup and the dev proxy in
`apps/web/vite.config.ts`. Three more sets of pages (solutions, comparisons,
free tools) are about to be added. Each one would need every list edited by
hand, and a page left out of one would go unnoticed. Only the front page had
structured data. Inner pages had no breadcrumb, and search engines had no way to
tie them to the company.

**Decided:**

- **One registry.** `apps/api/src/site/registry.ts` exports `PUBLIC_PAGES`. It
  has one row per indexable page: `{ path, title, group, footer, lastmod?, summary? }`.
  `group` is `product | solutions | compare | tools | legal | help`. The sitemap,
  `/llms.txt`'s page list, the footer's link groups, the front page's guides row
  and the dev/preview proxy are all built from it. `SITEMAP_PATHS` is its paths.
  Adding a page means registering its route and adding one row.
- **The tests start from the server, not the list.** Every public GET route
  that answers HTML must be in the registry, and every row must answer 200 with
  HTML. Two routes are reviewed exceptions: `/try` (a redirect, or the 404 page)
  and the unsubscribe link. The 404 page is also not indexed. Each row is then
  checked for: a title of 60 characters or fewer ending " | Entrisa", a
  description of 70 to 160 characters, one h1, a canonical link and `og:url` at
  `https://entrisa.com{path}`, one JSON-LD block, and internal links and assets
  that all answer 200.
- **Footer.** A band between the logo and the reviewed footer holds one
  `<nav aria-label="…">` per group that has footer rows: Product (product and
  help rows: Quickstart, Security & privacy, Support; plus the live demo while
  it is on), then Solutions, Compare and Free tools, each shown only once it
  has rows. Each link is at least 36 px tall. The reviewed footer (legal links,
  `stripe-reviewed.html`) is unchanged and stays hand-written; legal rows have
  `footer: false`. The old one-link "Help" nav is gone because Support now sits
  under Product.
- **Front page guides row.** A short "Guides and free tools" row sits above
  the footer and lists the registry's `tools` and `solutions` rows. While there
  are none, it renders nothing, not even its styles.
- **Structured data on every page** (this replaces "front page only" in 0043).
  `PageMeta.jsonLd` is now a list of the page's own nodes. `layout()` wraps them
  in one graph: first the `Organization` (`@id https://entrisa.com/#organization`)
  on every page, then, on inner pages, a `WebPage` and a "Home > page"
  `BreadcrumbList`. Both point to the Organization by `@id`. The front page
  keeps Organization + SoftwareApplication + FAQPage. `softwareApplication()` in
  `pages.ts` builds the product node: one Offer per plan, per location, priced
  from `PRICES` in USD, so other pages can reuse it. No ratings or reviews; a
  test looks for those keys anywhere in every graph.
- **Sitemap** lists only registry paths that answer 200. The server works
  this out on the first request, once every route is registered. `lastmod` is
  the deploy's date unless a row gives its own. `robots.txt` is unchanged.
- **Titles end " | Entrisa"** on every page, the legal pages and guides
  included, so one rule covers them all. Before this, inner pages used " · Entrisa".
- **Banned phrases** (certified, compliant with, attorney and the rest of the
  owner's list) are checked on every registry page, `/llms.txt`, every PDF the
  site serves (by its text) and every text file under `/tools`.
- **New words are { en, es } pairs** in `SITE_TEXT`. Only the English is served
  (0043). Each Spanish line is marked as needing a native speaker's review.

**Rejected:**

- **A hand-written list of HTML routes in the tests.** It would go stale the
  same way the four lists did. The test asks the route table instead.
- **Building the legal footer links from the registry.** The payment
  processor reviewed that footer byte for byte (decision 0020), so changing it
  is its own decision.
- **Fetching every registry page to build the footer.** The footer is built
  from the rows alone. The link-crawl test catches a row whose page does not
  answer.
