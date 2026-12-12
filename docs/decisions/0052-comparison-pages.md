# 0052 Comparison pages: Entrisa beside Envoy, SwipedOn, Greetly and iLobby

**Decided:** four public pages, `/envoy-alternative`, `/swipedon-alternative`,
`/greetly-alternative` and `/ilobby-alternative`. Each one puts Entrisa's price
for one site for one year next to the competitor's published plans, says what
Entrisa's price includes, says where the competitor may suit a site better, and
explains how to switch. They follow the public-site rules (0020, 0030, 0034,
0043, 0046): rendered on the server with `layout()`, readable with no
JavaScript, only the menu's script, one JSON-LD block (`FAQPage`), and listed
in the page registry (0054) with group `compare`, linked from the footer.

## Where the figures come from

- **One data file.** `apps/api/src/site/competitors.ts` holds, for each
  competitor, its plans with the price text exactly as published, the figure
  for one site for one year (`perYearForOneSite`), the free-plan text, notes,
  the pricing page (`sourceUrl`) and the day it was read (`checkedOn`).
  Entrisa's own prices come from `PRICES` and `TRIAL_DAYS`. A test refuses any
  number on a comparison page that does not come from one of those two places,
  and checks that each yearly figure is 12 times the monthly price it comes
  from.
- **Null means we don't know.** A figure that isn't public, or that nobody has
  verified in US dollars, is `null`. The page then says "See their pricing
  page" and shows no figure for it. SwipedOn/Sign In App is null today: its
  page showed pounds to our checker, and we don't convert currencies. Greetly
  Pro's yearly figure is 12 times its published monthly price (Lowry's call,
  12/12/2026); a test checks every yearly figure against its monthly price.
- **Every price is dated and linked.** The table's caption and each source line
  say "as published on {date}", with a link to the vendor's pricing page
  (`rel="nofollow"`).

## How prices are checked

- **Every 90 days, by Lowry** (or someone Lowry names), and whenever a vendor is
  known to have changed its pricing. Open each `sourceUrl` in a normal browser
  set to the United States, read each plan's price for one location, and
  update `competitors.ts`: the price text word for word, `perYearForOneSite`,
  and `checkedOn` for that row. Change the figures and the date together, in
  one pull request.
- **A figure that can't be confirmed** (a different currency, a login wall, a
  "contact us") becomes `null`. Never estimate.
- **Next checks:** 2027-03-12, then every 90 days. There's no automatic
  reminder; a date that has passed is a task for the owner, not a failing
  build (a test that broke every pull request on day 91 would block
  unrelated work).

## Names and what we say about competitors

- **Nominative use.** A competitor's name is used only to say which product
  we're comparing with, in plain text: no logos, no screenshots of their
  product, no styling that suggests a connection. Every page ends with "{Name}
  is a trademark of its owner. Entrisa is not affiliated with {Name}. Prices
  change; check their page." Where a product was renamed or merged (SwipedOn
  into Sign In App, iLobby into FacilityOS VisitorOS), both names are listed.
- **Only what their own page says.** Features in "Where {Name} may be a better
  fit" are ones their pricing page lists. We never say a competitor lacks
  something unless their page says so, and we use no adjectives about them. A
  test refuses "hidden fees", "overpriced", "rip-off", "cheap" and "scam" on
  these pages, along with the public site's banned claims.
- **Only what Entrisa does today.** "What's included" lists features from
  `docs/brief.md` ("What it does today"). The pages say plainly that Entrisa
  doesn't print badges, send text messages or import another product's visitor
  list today. The SQF line uses the approved wording ("helps you keep the
  visitor records SQF auditors ask for") and links sqfi.com.

## The sign-up link

Every Start free trial link on these pages, in the header too, goes to
`{appUrl}/signup?from={page-slug}`, so the source of a sign-up can be read in
request logs. `layout()` takes the slug as `signupFrom`. The sign-up page
doesn't read the query string: nothing from it is shown, stored in the browser
or sent with the sign-up (a browser test checks this).

## Language

The pages are served in English (0043). Every string is kept as an
`{ en, es }` pair (`COMPARE_TEXT`, and the pairs in `competitors.ts`). A test
checks that every pair is complete and that both sides have the same
placeholders. Each Spanish string is marked "es: needs a native read".

## Rejected

- **Converting the pound prices to dollars.** It would be a figure we made
  up. Lowry adds the published dollar figure once it is confirmed.
- **One page comparing everyone.** People search for one product's
  alternative, and each competitor's honest "better fit" is different.
- **Ratings, review stars or "best" claims** in the copy or in the JSON-LD.
