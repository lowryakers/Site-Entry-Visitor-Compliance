# 0036 Design to-do items: contrast, focus, reading width, pressed states

**Decided:** these changes implement the to-do items in the "Entrisa Design
Decisions" document (revision A, 12/9/2026). DS-COL-09 (grey step circles) is
optional and not included.

1. **Focus ring on the public site (DS-COL-07, O-5).** The default ring is ink
   (15:1 on the cream page, 17:1 on white), not amber (1.6:1 and 1.8:1).
   - **Footer:** the dark footer keeps amber (9.3:1).
   - **Teal areas:** inside the teal closing band and the teal cards the ring is
     white (5.9:1).
   - **Teal buttons:** a 3px ink ring outside a 3px white gap. The gap shows
     against the button and the ring against the page, on cream and on white
     alike.
   - **Unchanged:** the offset and radius, and the staff app's ink ring.
2. **Contrast test (DS-COL-08).** `test/invariants/contrast.test.ts` reads the
   colour tokens from the public stylesheet and the app's `app.css` (including the
   staff overrides). It checks every pair in use, including each focus ring read
   from its own rule:
   - text at least 4.5:1, and large display text 3:1;
   - field borders and focus rings at least 3:1.

   It prints every pair with its ratio.

3. **Legal reading width (DS-TYP-11).** The Terms, Privacy, DPA and 404 column is
   40rem (from 46rem), toward the classic 45–75 characters a line.
4. **Paragraph wrapping (DS-TYP-10).** Paragraphs and list items use
   `text-wrap: pretty`, on the public pages and in the app. Headings keep
   `balance`; buttons and labels are left alone.
5. **Tabular figures (DS-TYP-14).** Times, dates, prices and counts in the staff
   app use tabular figures: On site, the visit log, roll call, a visit and
   billing. The public price does not.
6. **Pressed states (DS-INT-02).** Buttons, choice rows, the staff tabs and
   button-style links show a pressed state a step darker than hover. Phones have
   no hover, so this is the only feedback a tap gets.
   - **App:** the background darkens (an inset shade), so the label keeps its
     contrast, and the button moves down a pixel unless reduced motion is asked
     for.
   - **Public site:** nothing moves the layout.
   - **Disabled buttons:** unchanged.
7. **Underlined links in the staff app (DS-INT-06).** Links inside text are
   underlined all the time, not only on hover, so colour is not the only cue
   (WCAG 1.4.1). Button-style links, the tabs and the roll-call button are not
   underlined.
8. **WCAG 2.2 AA in the browser tests (O-4).** axe now checks the `wcag22aa`
   tag (axe has no `wcag22a` tag). `e2e/wcag22.spec.ts` checks, on every device
   the suite runs:
   - the front page and a legal page;
   - sign-up;
   - a visitor checking in and signing;
   - On site, the visit log, Setup and Billing.

**Why:** WCAG 2.2 AA asks for contrast of text (1.4.3) and of controls and focus
indicators (1.4.11), visible focus (2.4.7), and not relying on colour alone
(1.4.1). Apple's HIG asks for 44pt touch targets, which are kept. Classic
typography puts a comfortable line at 45 to 75 characters.

**Unchanged:**

- the wording and markup of the Stripe-reviewed pricing, refunds and footer;
- the public site's single script, `/site/menu-v1.js`;
- the click budgets.

## Update, December 9, 2026: legal column at 36rem

The Terms, Privacy, DPA and 404 column is now 36rem (plus the 64px padding),
from 40rem. At 40rem full lines still ran to 83 characters on the Privacy
Policy and 85 on the Terms at 1440px. At 36rem, full lines (a paragraph's
last line excluded) measure:

| Page    | 40rem: min / median / max | 36rem: min / median / max |
| ------- | ------------------------- | ------------------------- |
| Privacy | 65 / 76 / 83              | 58 / 67 / 73              |
| Terms   | 66 / 75 / 85              | 51 / 66 / 77              |

A few Terms lines made of narrow letters still reach 77; the median sits well
inside 45–75. The legal pages are English only.

The contrast test now reads the ring colour of the `.closer :focus-visible`
rule (white inside teal areas) from `home.ts`, as it does for the other rings,
instead of assuming white.
