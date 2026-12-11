# 0046 The front page's industry cards open one at a time

**Decided:** the three industry cards on the front page ("Built for plants and
warehouses") show one open card at a time. The open card is the big teal one
with a sample of what Entrisa does for that kind of site. The others are
compact grey cards: icon, title and description. Food, beverage and supplement
plants is open first, as the page was before.

- **A second public script, on the front page only.** `/site/industries-v1.js`
  (about 1.4 KB, 0.7 KB gzipped) is loaded with `defer` after the menu's
  script. It is external and versioned, served `immutable` like the menu's
  script (0030). There is no inline script and no `on…=` attribute, as the
  Content Security Policy requires (`script-src 'self'`, #52). Every other
  public page still runs only the menu's script, and the tests say so.
  **Amends 0030**, which allowed the menu's script alone.
- **Without JavaScript the page is as before.** Food is open and the other two
  show their descriptions. Only their sample pictures wait for the script, and
  each is one picture with a label (`role="img"`, "Illustration, with sample data: …"), as
  elsewhere on the page. The headings become buttons only when the script runs, so
  no button ever does nothing.
- **One button per card.** The script makes each card's heading a `<button>`
  with `aria-expanded` and `aria-controls` (its panel). A tap anywhere on a
  closed card opens it. Enter and Space work as on any button. The open card's
  button does nothing.
- **Layout.** At 900px and wider the open card takes the big left slot (CSS
  `order`), and the other two stack on the right. Under 900px the cards keep
  their order and the open one opens in place. Keyboard order follows the
  page's order, not the visual slot.
- **Motion.** The change is a view transition of 200ms, ease. Under
  `prefers-reduced-motion`, or in a browser without view transitions, the
  swap is instant.
- **Contrast** on a grey card (#E9EDEF): title 14.3:1, description 6.5:1, the
  card's edge (#76878F) 3.2:1 against the card and 3.3:1 against the page.
- **Samples are only what Entrisa does today, in its own words:**
  - the warehouse pack's driver questions;
  - the staff app's "On site now" list (name, visitor type, "Since {time}"),
    marked as sample data;
  - the message a contractor sees when the site needs a current certificate
    and the date has passed.
- **Spanish.** The front page is English. Each new line is kept in English and
  Spanish (`INDUSTRY_TEXT`), and a test keeps every pair whole, for a Spanish
  front page later. The Spanish needs a native speaker's read.
