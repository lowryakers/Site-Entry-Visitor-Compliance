# 0053 Free tools: sign-in sheets, entry procedure template, health questionnaire, QR poster maker

**Status: Proposed.** For the owner to accept.

**Problem:** people searching for a visitor sign-in sheet, a visitor policy or
a "sign in here" QR poster are the people Entrisa is for, and today the site
has nothing for them. Each tool has to be honest about what it is (a blank
form, a template), cost nothing, need no account, and store nothing.

**Decided:**

- **Four public pages**, server-rendered in `layout()`, readable with no
  script, each in the page registry (0054) with `group: 'tools'`,
  `footer: true`, so they are in the sitemap, `/llms.txt` and the footer's
  "Free tools" group:
  - `/visitor-sign-in-sheet`: three one-page PDFs (visitor; food plant visitor,
    with "Health questions answered (Y/N)" and "Initials of staff"; contractor,
    with insurance expiry and "Rules signed (Y/N)"). US Letter landscape, 12
    rows. A preview PNG of each, "How to use it", "What paper can't do", three
    questions with FAQPage data.
  - `/visitor-policy-template`: the entry procedure as Word and a 2-page PDF.
  - `/visitor-health-questionnaire`: a one-page PDF with the food pack's
    screening questions, Yes/No boxes, name, date, signature and "If you answer
    yes to any question, do not enter. Tell [contact]." The page links
    21 CFR 117.10 at ecfr.gov.
  - `/qr-sign-in-poster`: the poster maker (below).
- **Every page ends** with "Do this on their phone instead" and a "Start free
  trial" link to `{appUrl}/signup?from={page-slug}`. Sign-up never reads its
  query string (`AccountPages.tsx`), so `from` is ignored and nothing of it is
  stored; a browser test checks local and session storage and cookies.
- **Files are generated, committed, versioned.**
  `apps/api/src/site/tools/files.ts` makes them with pdfkit (Helvetica, no
  embedded font) and the app's own `.docx` writer;
  `apps/api/scripts/make-tool-pdfs.ts` writes them and their previews
  (pdftoppm) to `apps/web/public/tools/`. Builds are deterministic (fixed PDF
  creation date, fixed zip time), so a test rebuilds every file and compares
  the bytes: a committed file can never drift from its source. Names end
  `-v1` and are served with a year's immutable cache, like `/media`. A change
  of content is a new version, never the same name.
- **One source for each text.**
  - The questionnaire's questions come from `packs/food_plant.json` (every
    yes/no question with an `allowedAnswer`, once each), never retyped. Today
    that is the illness and open-wound questions.
  - The procedure comes from `anySiteProcedure()` in
    `packages/shared/src/procedure.ts`: the shared `TEMPLATE` (0031) with its
    opening note replaced by the free-template note, and every `{{field}}` a
    `[bracket]` from `ANY_SITE_PLACEHOLDERS`. A field without a placeholder
    throws. The Word file and the PDF both come from this one function.
  - Every new string is an `{ en, es }` pair in `apps/api/src/site/tools/text.ts`
    (pages and files). Only the English is served (0043). The Spanish is marked
    for a native read. The sheets' Spanish column headings are there, not printed yet.
- **The note**, boxed at the top of the template page, the questionnaire page
  and both files: "Template to adapt to your site. It is not legal advice, and
  using it does not by itself meet any standard. Review it against your own
  program and audit standard." The template still names no standard (0031's
  check runs on both generated files). The template page uses the approved
  phrase once and links sqfi.com.
- **"Approved by" left the template.** The owner's banned-phrase rule covers
  every template. The document-control line and revision history now say
  "Approver: [name and role]" and "[date, change, approver]". This changes the
  app's procedure download (0031) by those two words.
- **The poster maker** is a plain form posting to itself:
  - Fields: site name (optional, at most 60 characters); link (required, at
    most 300, `https://` followed by a host, no user name or password, no
    spaces or control characters, so never `javascript:`, `data:` or
    `file:`); languages (English, or English and Spanish).
  - The answer is a printable page in the site's layout: the QR as inline SVG
    from `qrSvg()` in `try.ts` (uqr, the encoder the front page already uses),
    10 cm square when printed; "Sign in here" (and "Regístrese aquí"); the site
    name; the link in full; "Poster made free at entrisa.com". `@media print`
    hides everything else.
  - On screen, a Print button from `/site/print-v1.js`, the page's one extra
    script. Without the script the button stays hidden and the page says to
    use the browser's Print.
  - A refused form comes back with status 400, the values kept and the errors
    in place (`role="alert"`, `aria-invalid`).
  - The result is `no-store` and `X-Robots-Tag: noindex`, has no canonical
    link and is not in the sitemap. It cannot be shared: POST only, and GET
    shows the empty form.
  - Limits: 20 a minute per address, a 2 KB body (413 beyond), and the
    same-origin rule.
- **Same origin for a website form.** The same-origin hook accepts only the
  app's origin. The poster form is served on entrisa.com and posts from there,
  so a route may set `websiteForm: true` to also accept `https://entrisa.com`.
  It is still refused from any other origin or with none. The routes invariant
  keeps the list of such routes reviewed (today only `POST /qr-sign-in-poster`)
  and checks each is public and rate-limited.
- **Nothing stored, nothing logged.** No tool touches the database. The
  logger's request serializer records method, path, host and address, never
  a body. A test posts a form to a server logging at `trace` and finds none of
  it in the log.

**Rejected:**

- **Generating the files on request.** They never change between deploys, a
  static file is cached at the edge, and committing them lets a reviewer see
  exactly what is published.
- **A Spanish poster maker page or Spanish files now** (0043: English site;
  Spanish after a native read).
- **A JavaScript QR library in the browser.** The server makes the SVG; the
  only script is the Print button.
- **Accepting the website's origin on every changing route.** It is only needed
  for forms on the website. A per-route flag keeps the rest exactly as they were.

**Honest limits, for the owner:**

- The procedure template is written for a site that signs visitors in with
  Entrisa (QR, pass, on-site list). The page says so: a plant on paper must
  rewrite sections 4, 6 and 7. A neutral version would be a second template
  to keep in step with 0031's.
- The questionnaire has two questions, because the food pack screens on two.
  Its stop line ("do not enter") is stricter than the pack's open-wound
  message (see reception for a dressing). On paper there is nobody to make
  that distinction.

**Later:** Spanish pages and files after a native read; print the Spanish
column headings; a version of the template for sites without Entrisa, if
people ask for one.
