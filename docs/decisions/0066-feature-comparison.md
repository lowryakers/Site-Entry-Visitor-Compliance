# 0066 The feature comparison: /compare, its downloads, and Sign In App's prices

**Decided:** a public page that puts Entrisa beside five visitor sign-in
vendors (Envoy, Sign In App, Greetly, FacilityOS and Vizito), feature by
feature and plan by plan, in English at `/compare` and in Spanish at
`/es/compare`, with the full comparison to download at `/compare.json` and
`/compare.md`. It follows the comparison pages' rules (0052) and the cost
guide's (0063): rendered on the server with `layout()`, no app JavaScript, only
the menu's script, one JSON-LD graph (WebPage and breadcrumb, no ratings or
reviews), rate-limited, and in the page registry (0054), so the sitemap,
`/llms.txt` and the footer (Compare) pick it up. The footer links the English
page; the two languages link each other and carry reciprocal hreflang.

## The data

- **One data file.** `apps/api/src/site/feature-matrix.ts` (`MATRIX`) is
  Lowry's `feature-matrix.json`, converted word for word: every vendor cell was
  read from the vendor's own public pages on 2026-12-13 and carries the page it
  came from (`source_url`) and that date (`checked_on`). Nobody rewords,
  re-researches or "improves" a cell in code review; a cell that looks wrong is
  raised with Lowry and left as it is.
- **Entrisa's own prices are never typed.** The data's Entrisa figures are left
  out of the TypeScript file; the page and the downloads read `PRICES` and
  `TRIAL_DAYS`, so a price change needs no edit here. A test refuses any other
  number on either page or in either download.
- **The figures agree.** Where `competitors.ts` (0052) also prices a vendor
  (Envoy, Greetly, FacilityOS, Sign In App Core), the figures must be equal; a
  test fails if they differ.
- **Vizito is in this data only.** It has no alternative page and is not in
  the cost guide. Its price stays in euros as published ("€1,199.40") and is
  never converted.

## Two statuses

- **Vendor status** (`status`): the vendor's own lowest-priced plan that has
  the feature, named in `plan`: included, add-on, higher plan, offered with the
  plan not stated, or not listed.
- **Status at the priced plan** (`match_status`): the same feature judged at
  the plan named in the vendor's price row: Included, Costs extra, Plan not
  stated or Not listed. This is what the pages show, as a word in every cell; a
  symbol beside it is hidden from screen readers, and no meaning rests on
  colour or symbol alone.

## "Not listed" is not "missing"

"Not listed" means we did not find the feature on the vendor's public pages on
the date shown. It never means the vendor lacks it, and no sentence on the
page or in the downloads says a vendor lacks, doesn't have, "no tiene" or
"carece de" anything (a test checks both languages). The only absence wording
is "Not listed" / "No indicado" and the caveat that explains it, which both
pages and both downloads carry.

## Re-checking

Every 90 days, by Lowry (next: **2027-03-13**), and whenever a vendor is known
to have changed its plans: open each cell's `source_url`, and update its
`status`, `plan`, `match_status` and `checked_on` together, in one pull
request, with the vendor figures in `competitors.ts` if they changed. As with
0052, a date that has passed is a task for the owner, not a failing build.

## The downloads

People compare products by pasting pages into AI tools. `/compare.json` and
`/compare.md` give them the whole comparison in a form those tools read well:
a short how-to-read paragraph and the caveat first, then every vendor's priced
plan and every cell with its status, plan, source and date. Both are served
with `Cache-Control: public, max-age=3600`, and the JSON with
`Access-Control-Allow-Origin: *` so any site or tool can read it. They are not
HTML, so they are not registry rows; `/llms.txt` lists them in its own
"Comparison data" section. (The pages do not add `<link rel="alternate">`
tags for them: `layout()` has no way for a page to add head links, and adding
one was not needed for this.)

## Words the site never prints

The site never says "approved by" (Lowry's rule 1, `banned-phrases.ts`). One
data note (Envoy's certificate-of-insurance cell) quotes a help article that
says uploads are "approved by an admin". The note stays in the data word for
word; the page and the downloads show "See the source for the details." with
that cell's source link in its place, and a test keeps that substitution to
notes the banned list would refuse. Lowry decides whether to reword the note or
to make a narrow exception to the rule here.

## Sign In App's prices

Lowry read https://signinapp.com/pricing in a US browser on 2026-12-13: Core
$630, Enhanced $1,260 and Pro $1,890 per site per year, and Enterprise by
contact. They replace the null figures (and the stale "Executive" plan) in
`competitors.ts`, with `checkedOn` 2026-12-13 for that vendor only, so the cost
guide and `/swipedon-alternative` now show a figure. The page's currency
depends on where the reader is, which the alternative page now says. The
cost guide's "currency not verified" row and the alternative page's "See
their pricing page" row stay tested with a made-up competitor.

## Pending: scheduling

Appointment scheduling for deliveries and visits (0047) is a pending row in
the data, not shown. It is added once `SCHEDULING_ENABLED` is on in production
and the privacy policy line is published.

## Also

- Each of the four alternative pages shows the same price row and the eight
  core rows for Entrisa and that vendor only, under "What's included", with a
  link to `/compare`.
- The front page links "How Entrisa compares" from the pricing note, outside
  the paragraph the payment processor reviewed (`stripe-reviewed.html` is
  unchanged).
- The group headings in the full table use `scope="rowgroup"`: each heads the
  rows of its own `<tbody>`, which is what `rowgroup` means (`colgroup` would
  point at columns).
