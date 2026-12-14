# 0071 Terms 2026-12-4, Privacy 2026-12-8, DPA 2026-12-4, pricing copy and Plain terms

**Status:** Accepted (owner, December 14, 2026). PR-K of the December 14 build
plan. The refund wording, including the 60-day refund line, is held for PR-L.

## Decided

- **Terms 2026-12-4** (2026-12-3 stays on file). Three additions in the owner's
  words. Nothing else changed, and section 1 is word for word 2026-12-3 (a test
  compares them):
  - Section 3, **Setup help:** on request we set up one location from the
    customer's forms. They approve everything, the wording stays theirs, and
    our copies of their files are deleted within 30 days.
  - Section 4, **Cancel any time:** from Billing, "three taps and you can skip
    the question", or by email. The trial sentence is unchanged. This sentence
    is true once PR-A (an optional reason, "Skip and cancel") merges, and PR-K
    merges after PR-A.
  - Section 4, **Records promise:** if a packet or spreadsheet leaves out a
    visit, a signature or the signed wording, or we cannot produce one, we fix
    it within 5 business days or refund what was paid in the last 12 months. It
    covers records captured in Entrisa. It does not cover imported files, what
    an auditor, insurer or regulator decides, or whether a site's own questions
    and agreements meet a standard.
  - No price lock is added. The earlier-price sentences stay as they were.
- **Privacy 2026-12-8**, built on 2026-12-6, which was in force. It adds:
  - access by our support staff, and by helpers a customer invites, during
    setup and help;
  - setup files, deleted within 30 days;
  - auditor links that expire;
  - webhooks that send data where the site says, never screening answers;
  - what a tablet, a visitor's phone or a staff phone keeps until it is sent (an offline
    sign-in, a remembered certificate), never screening answers;
  - published totals, which carry no personal data.

  It also takes in the private-file-store wording from the 2026-12-7 draft
  (decision 0058). That draft was never published and is retired: the file is
  removed, so the version number 2026-12-7 was never in force. PR-O's drafts
  from a paper form are described (owner, December 14): Anthropic is a
  subprocessor in section 5 ("Drafts a site's questions from an image of the
  site's blank form, when the owner asks | An image of the customer's blank
  form"), and section 4 says the image is used to draft the questions, the
  owner approves the draft before anything is published, and Entrisa does not
  keep the image after the draft is made. The DPA is unchanged: its clause 4
  points to the Privacy Policy's list.

- **DPA 2026-12-4.** The 2026-12-3 draft differed from 2026-12-2 (in force) by
  the file-store clause alone. It is published as 2026-12-4 with an effective
  date, and the draft file is removed. A test checks that the DPA in force is
  2026-12-2 word for word apart from that clause.
- **No unpublished drafts in `legal/`.** A test lists every file on record and
  refuses "when published".
- **Pricing on the front page:**
  - The yearly plan comes first: "Save $98, two months free" and "$490 a year,
    which is $40.83 a month, billed yearly."
  - The clock: the 14-day free trial, then the refund rule in force today.
  - What is included and what is not.

  Every figure comes from `PRICES`, `TRIAL_DAYS` or a named constant in
  `src/site/pricing.ts`. The payment processor's paragraph changes in one
  sentence, on purpose, with `stripe-reviewed.html`: "…are the only extras."
  becomes "…are priced separately; nothing else is." The sample audit packet
  link uses `SAMPLE_PACKET_PATHS.en` from the registry (decision 0070).

- **Plain terms** (`/plain-terms`, with a registry row and a footer link): the
  Terms in short lines, each linked to the section it comes from. The section
  ids are read from the Terms file, so a renumbered section fails the build.
  The page says the Terms apply if the two differ. For refunds it points to
  section 4 rather than repeating the rule.

## Copy rules (the owner's answers, December 14, 2026)

The ban is on claims about Entrisa in marketing and comparisons: "the only tool
that…", "the cheapest", "lowest price", "SQF compliant", certification, or
outside review. In Spanish the ban covers "el único", "la única", "el más
barato" and "el precio más bajo"; "solo" is not banned. Limiting words in legal
text are not claims, and the legal wording stays as it is.

`test/api/banned-words.test.ts` checks:

- **The marketing site:** every registry page except /terms, /privacy and /dpa,
  with scheduling and the demo on and off, attributes and JSON-LD included,
  plus /llms.txt. The words "only", "cheapest" and "lowest" are not used at
  all, and the claims are not made.
- **UI copy** (`apps/web/src/i18n/*.ts`) and **email templates**
  (`apps/api/src/email/templates.ts`): the claims.
- **Not checked, by path:** `legal/terms`, `legal/privacy` and `legal/dpa`
  (served as /terms, /privacy and /dpa). Also the comparison data,
  `apps/api/src/site/feature-matrix.ts`, and its downloads /compare.json and
  /compare.md. Its vendor notes and plan names describe competitors' plans word
  for word. Its strings are taken out of the comparison pages, and the pages'
  own words are still checked.

The site copy that said "only" or "lowest" is reworded with the same meaning.
The comparison data is left as it was.

## Rows not shown yet stay out of the downloads

`/compare.json` and `/compare.md` no longer carry `pending_rows` (the "Not
shown yet" section). It read as a note for us ("Add this row only after
SCHEDULING_ENABLED is on in production…"), not for readers. The data keeps the
row in `feature-matrix.ts`, as decision 0066 describes. This part is its own
commit, so it can be dropped if the owner prefers the note public.

## /security matches the Privacy Policy and DPA on uploaded files

Approved by the owner (December 14, 2026) on one condition: /security says
what Privacy 2026-12-8 says about uploaded files and nothing production does
not do. Its file-storage lines use the Privacy Policy's own words (a separate
private file store at Railway; not in the database backups and no backup copies
of its own; encrypted at rest by Railway by default; opened through a
short-lived link after an access check). The draft's extra details (bucket,
no versioning or snapshots, a link that works for about a minute, the bucket
reached over HTTPS) are left out: the Privacy Policy does not say them, and
nothing in the configuration requires an https bucket address. A test checks
each line against the Privacy Policy and that none of those details return.
The downloadable `entrisa-security.pdf` is the owner's file and still has the
earlier wording; it needs a new PDF from him.

## The draft-marking check reads the marking, not the word

`site.test.ts` refused the word "draft" anywhere in a legal document in force,
to catch the first versions' marking ("Version 2026-12 draft, pending attorney
review."). Privacy 2026-12-8 now says the AI feature drafts questions, so the
check is narrowed to the marking itself: the version line calling itself a
draft, "attorney", "lawyer", "pending … review" or "not final". A test shows it
still catches the 2026-12 Terms and Privacy markings.
