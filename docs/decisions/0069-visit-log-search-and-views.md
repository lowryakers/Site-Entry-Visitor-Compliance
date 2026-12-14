# 0069 Visit log: one search box and fixed views

**Status: Accepted (owner, December 14, 2026).** PR-H of the December 14 plan.

**Problem:** staff open the log to answer a question: was this person here,
who came in without a current certificate, who was turned away, who is still
inside. The log's search matched a full name, email or company. It did not
match the host, it missed "López" when "lopez" was typed, and there was no
way to see refusals at all.

**Decided:**

- **One search box** matches first name, last name, company, host and email,
  anywhere in the text: "lop" finds Ana López, and so does "Río" for her
  company Río Welding. Email was already searched, and still is.
  - Case and accents are ignored on both sides: every Latin letter with an
    accent (U+00C0 to U+024F) becomes its plain letter, then the text is
    lowered. Postgres's built-in `translate()` does it; no extension.
  - The user's `\`, `%` and `_` are escaped, so they are text to find.
  - On the server, in the same query as the list, so a limit counts matches.
- **No index.** A search reads one site's own visits, newest first, through
  the existing `visits (org_id, signed_in_at)` index. Measured with 50,000
  visits in one org (a busy site's three years), a search that matches
  nothing takes 180 ms. `translate()` is the cost (about 7 µs a call), so it
  runs on text with accents and is skipped for plain ASCII, where lowering
  is the same thing: without that, the same search took 1.75 s. A trigram
  index can't help here: every row of the org is still read to sort by date
  and join the person, and a stored, folded column on `visits` would break
  its sign-out guard (a BEFORE trigger sees generated columns as null).
- **Fixed views, not saved searches.** The brief's "saved filters" are
  presets, the same for every site, and nothing is stored per user:
  - **Expired or missing certificates:** the visits whose documents staff see
    flagged, by the same rule (`status` is not `current`, so a file staff
    added later counts, decision 0045), worked out in SQL.
  - **Refused sign-ins:** see below.
  - **Still on site:** visits not signed out.
  - **This week:** from Monday at midnight on the viewer's device. With a
    typed "From date", the later of the two.
  - One view at a time; the search and the date apply to any of them.
  - The view, the search and the date are in the address (`?view=`, `?q=`,
    `?from=`), so a reload, a shared link and Back from a visit come back to
    the same list. Choosing a view adds a history step; typing replaces it.
- **Refused sign-ins are listed, never explained.** A refusal is not a visit:
  it is an audit row, `visit.blocked`, written when screening or a missing
  certificate stops someone (decision 0016). The list shows the name, the
  visitor type, the time and "Not let in", and nothing else. The question,
  any answer and the document kinds are never read by the query, so a
  screening refusal looks exactly like a certificate refusal and the reason
  can't be guessed from what is missing (decision 0021). Refusals are not
  links: there is no more to open. They are searched by name and email, as
  that is all a refusal keeps of the person; their host is not recorded.
  They do not appear among visits in the other views.
- **Access is unchanged:** any signed-in staff member sees the log and the
  refusals (`access: 'user'`); exports stay with owners and admins.

**Rejected:**

- **User-saved filters:** a table, a name field and a manage screen for four
  questions every site asks. Decision 0012 prefers a default to a new field.
- **`unaccent`:** an extension to install on every database, not marked
  immutable, and no faster per row for this.
- **Showing why a refusal happened** when it was a certificate: a row with
  no reason would then mean screening, which tells the reason by elimination.
- **A view per checkbox (combine any):** "refused" and "certificates" don't
  combine (a refusal has no documents), and one choice is fewer taps.

**Checks:** `apps/api/test/api/visit-search.test.ts` (search, every view
against its rule over the whole log, refusals without a reason, another site's
rows never returned) and `apps/web/e2e/visit-search.spec.ts` (English and
Spanish, reload and Back, axe WCAG 2.2 AA, no sideways scroll, 44 px views).
Tenancy of the new queries is the tenancy invariant's: both run in
`withTenant`. Screenshots: `docs/screenshots/visit-search/`.
