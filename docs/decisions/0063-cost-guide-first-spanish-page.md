# 0063 The cost guide, and the first public page served in Spanish

**Decided:** a public guide for searches like "how much does visitor management
software cost", in English at `/visitor-management-software-cost` and in
Spanish at `/es/visitor-management-software-cost`. It follows the comparison
pages' rules (0052): rendered on the server with `layout()`, readable with no
JavaScript, only the menu's script, one JSON-LD block (`FAQPage`, no ratings),
rate-limited, and listed in the page registry (0054), so the sitemap,
`/llms.txt` and the footer pick it up. The footer links the English page, under
Compare.

## The prices

- **One data file.** Every competitor figure, plan name, date and source comes
  from `apps/api/src/site/competitors.ts` (0052); Entrisa's comes from `PRICES`
  and `TRIAL_DAYS`. The table shows, for each competitor, its lowest-priced
  paid plan with a verified US-dollar figure, and every vendor listed as
  priced by quote. A competitor with no verified US-dollar figure (Sign In App
  / SwipedOn today) shows the vendor's own words and "Currency varies; not
  verified in US dollars", and no figure. Every row links its source
  (`rel="nofollow"`) and says "as published on {date}".
- **Nothing typed.** A test refuses any number on either page that is not in
  the data file or `PRICES`, and any price, trial length or vendor address
  typed into `cost-guide.ts`.
- **Left out:** Vizito, which is not in the data file. Adding a vendor is a
  change to `competitors.ts`, with its source and date, and the guide picks it
  up. There is no free cost calculator on the site, so the guide links none.

## Spanish

- **Amends 0043 and 0046**, which kept the public site English with every
  string waiting in Spanish. This page is served in both, because Lowry asked
  for it: a Spanish search for the same question is a real one.
- **Each language has its own address**, `lang`, canonical and title, and both
  carry reciprocal `hreflang` links (`en`, `es`, and `x-default` = English).
  Each page links the other.
- **`layout()` takes `lang` and `alternates`.** With `lang: 'es'` it sets
  `<html lang="es">`, `og:locale` `es_US`, the WebPage's `inLanguage`, "Inicio"
  in the breadcrumb, and the header's words (Precios, Iniciar sesión, Comenzar
  prueba gratis, Menú). The footer stays English, as its links name English
  pages, and is marked `lang="en"`. Every other page is exactly as before.
- **Vendors' words stay theirs.** Price text quoted from a vendor's page is
  shown in the vendor's English on the Spanish page, marked `lang="en"`.
- **A native speaker's read is still owed.** Every Spanish string is kept beside
  its English in `COST_TEXT` (a test keeps each pair whole, with the same
  placeholders) and marked `// es: needs a native read`.

## What we say

- **Only what Entrisa does today.** "What you get" reuses the comparison
  pages' reviewed list (`COMPARE_TEXT`), so there is one copy of it.
- **About other vendors, only what the data file backs.** "What drives the
  cost" talks about pricing in general (per location, billing, add-ons,
  hardware, number of sites); each general line has an example in the data
  file. It never says a vendor lacks something. The test refuses "hidden fees",
  "overpriced", "rip-off", "cheap" and "scam" (and their Spanish), along with
  the public site's banned claims.
