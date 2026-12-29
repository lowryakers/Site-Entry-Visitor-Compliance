# 0043 Search results and share cards for the public site

**Context:** the public pages answered 200 on `entrisa.com`, `www.entrisa.com`
and `app.entrisa.com` with no canonical address, short titles and one-line
descriptions, no share-card tags and no structured data. Decision 0034 says
search engines should index the website, not the app's address.

**Decided:**

- **One address per page.** Every public page carries
  `<link rel="canonical" href="https://entrisa.com{path}">`, built from
  `COMPANY.website`, on whichever host serves it. `www.entrisa.com/*` moves
  permanently (301) to `https://entrisa.com/*`, path and query kept. The 404
  page has no canonical link.
- **The app stays out of search results.** The app shell (`/app`, `/signup`,
  `/login`, `/auth`, `/e/…`) is sent with `X-Robots-Tag: noindex`. It is not
  blocked in `robots.txt`, so crawlers can read that header. `robots.txt`
  still allows everything and names the sitemap; no crawler is singled out.
- **Titles and descriptions say what each page covers.** The front page:
  "Visitor Sign-In App for Plants & Warehouses | Entrisa". Descriptions are
  70 to 160 characters, one per page, and keep the price and trial facts
  true (from `PRICES` and `TRIAL_DAYS`).
- **Share cards.** Every public page has Open Graph tags (title, description,
  canonical URL, `website`, site name, `en_US`) and a 1200×630 image,
  `/brand/og-entrisa.png`: the logo, "Visitor sign-in for plants and
  warehouses" and a product screenshot with sample data. Twitter uses
  `summary_large_image`. No SQF or NSF marks.
- **Structured data on the front page only:** one
  `<script type="application/ld+json">` with `Organization` (Clinker Software
  LLC, brand Entrisa), `SoftwareApplication` (two offers, $39 a month and $390
  a year, per location) and `FAQPage`. The FAQ data is built from the same
  list as the visible "Questions, answered", so the two cannot drift apart.
  No ratings or reviews.
- **The one-script rule (decision 0030) is about code that runs.** A JSON-LD
  block is data: browsers never execute it, and "<" in it is escaped so it
  cannot close the tag. The site tests now allow exactly the menu's script as
  executable, and check every JSON-LD block parses. There is no CSP on the
  public site today; if one is added, `application/ld+json` needs no
  `script-src` allowance.
- **The sitemap gives each page a `<lastmod>`:** the deploy's date, since pages
  change only with a deploy.
- **`/llms.txt`**, as plain text: a short summary with the real prices and
  links to the public pages. It is cheap, but not a ranking lever; search
  engines ignore it.
- **The guides' screenshots are cached for a day,** not a year, and keep their
  names: they are replaced in place when the product changes.

**Not done here:**

- **A Spanish `/es` page:** it needs approved copy. When it exists, it gets
  `hreflang` alternates (`en`, `es`, `x-default`) and sitemap entries.
- **IndexNow:** it needs a key file and a ping from the deploy. Cloudflare's
  Crawler Hints would need the site proxied through Cloudflare.

## Addendum (December 27, 2026)

The share image is now `/brand/og-entrisa-v2.png` (1200×630), in the Deep
Teal, Sunset Orange and Bricolage Grotesque look of decision 0114. The file
name carries a version so link previews in iMessage, X, LinkedIn and Slack
fetch the new picture instead of a cached old one, and so the site can cache
it for a year under the versioned `/brand/` rule. The old `og-entrisa.png`
is removed. A future change to the picture gets a new version number.

## Addendum (December 28, 2026)

The share image is now `/brand/og-entrisa-v3.png` (1200×630), drawn to match
the current front page: the page's warm white, the Deep Teal logo, the
headline "Visitor sign-in for plants and warehouses" in Bricolage Grotesque
with "plants and warehouses" in Sunset Orange, the line "QR sign-in,
screening, and signed site rules, in English and Spanish.", and the hero's
"On site now" card on its teal panel, with sample names only. Pages now also
send `twitter:image`, the same address as `og:image`.

The picture is no longer a hand-made file: `apps/web/scripts/make-share-image.ts`
renders it from an HTML template in Chromium at 1200×630 (scale 1), from the
site's own font and logo files. The rule above holds: `og-entrisa-v2.png` is
removed, and the next change to the picture is `og-entrisa-v4.png`, made by
raising the script's version.

## Addendum (December 29, 2026)

The share image is now `/brand/og-entrisa-v4.png` (1200×630), the same card
with the new teal-tile logo v2 (`entrisa-logo-horizontal-teal-v2.svg`,
`docs/brand/BRAND-GUIDE.md`); its words and layout are unchanged.
`og-entrisa-v3.png` stays in place for caches that hold it.
