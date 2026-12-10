# 0039 A public help page, and the two guides

**Decided:** the public site has a help page at `/support` and two guides,
`/quickstart` and `/security`. All three are server-rendered in the site's own
layout like the legal pages, are served on every address the service answers
to, and are listed in the sitemap. None runs a script of its own: the only
script stays the phone menu's `/site/menu-v1.js` (decisions 0020, 0030).

- **`/support` is bilingual:** English first, then the same help in Spanish in
  a `lang="es"` section. It covers how to reach us (hello@entrisa.com), what to
  include and what never to send (a password or a sign-in link), billing and
  cancellation (the owner's Billing page; refund terms in the Terms of
  Service), links to the two guides, and system status.
- **No reply-time promise** (Lowry, 2026-12-10). The homepage makes none
  either.
- **The guides** carry the words of Lowry's two PDFs, which can be downloaded
  from each page: `/guides/entrisa-quickstart.pdf` and
  `/guides/entrisa-security.pdf`.
  - They are in English only, as the PDFs are. The Spanish part of `/support`
    says so.
  - The Quickstart's five screenshots show sample data for a fictional plant.
    Its two QR codes point to a local development address, not a live site.
  - The security page names **Resend** as the email sub-processor, which is
    what sends Entrisa's email. Privacy Policy version 2026-12-3 still names
    Postmark. The policy needs a new version, and that is a legal change made
    outside this decision.
- **Status:** until a public status page exists, `/support` says one is coming.
  Setting `STATUS_URL` in `apps/api/src/site/support.ts` links it instead.
  That is an outbound address, so the "loads nothing from another address"
  test will need a deliberate exception then.

## Where the links go

- **Footer band:** a "Support" link sits beside the logo, in
  `<div class="footlogo">`, **outside** `<footer class="bottom">`. The footer
  element is one of the three parts the payment processor reviewed (fixture
  `stripe-reviewed.html`, footer md5 prefix `343b33be8d`). Keeping the link out
  of it leaves all three parts byte for byte the same.
- **Front page:** the "Questions?" section adds "More help: Support". That
  section is not one of the reviewed parts.
- **Guides:** linked from `/support`, and from each other where they point to
  help.

## Tests cover pages added later

The site tests that check every public page (one script, the shared header and
footer, the phone menu, the logo, nothing loaded from another address, and now
the footer's Support link) loop over the sitemap's list (`SITEMAP_PATHS`). A
page added there is checked without anyone extending a test. Every `/guides/`
file a page names must exist in `apps/web/public/guides/`.

## Rejected

- **A link inside the reviewed footer.** It would change the reviewed part and
  force a fixture update.
- **A script-based or third-party help widget.** It would break the
  one-script rule and load from another address.
- **A Spanish-only duplicate page.** One page with both languages is easier to
  find and to keep in step.
- **Publishing the PDFs only.** They are harder to read on a phone, and outside
  the site's layout and tests.

## Later

- A public status link.
- Spanish guides, if customers ask.
