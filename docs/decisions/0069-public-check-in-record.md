# 0069 Our own check-in record, published at /record

**Status: Accepted (owner, December 14, 2026).** PR-G of the December 14 build plan.

**Problem:** a buyer has no way to see how check-ins on Entrisa actually go,
and we have no count of our own. A count has to be cheap enough that it never
slows or stops a visitor, honest enough to include our failures, and private
enough that no one site, visitor or answer can be read from it.

**Decided:**

- **Fixed definitions.** Each counts once per answer we send, per site
  (location), per day in UTC:
  - **Started:** `POST /api/entry/:entryToken/visits` answered, for a site we
    know (its entry token resolved). That is a visitor's phone or a kiosk
    sending a filled-in check-in. Loading the form is not a start: a kiosk
    loads it once for many visitors, and a phone reloads it. A check-in sent
    again (after an error, or after a 409 because the site changed an
    agreement) is a second start.
  - **Finished:** that answer saved a visit (`outcome: 'signed_in'`). The
    route marks it once the transaction has returned.
  - **Error:** any answer of 500 or above to an `entry` route (the visitor's
    form, returning check, documents, check-in, pass and sign-out), for a known
    site, that did not save a visit. A 503 because the file bucket could not
    confirm a document is an error: it is ours. A saved visit is never also an
    error. An error on a later step (the pass, sign-out) is counted though it
    has no start; the page says errors are counted at any step.
  - **A refusal by the site's own rules** (a screening answer, a missing
    document at a site that blocks) is **started, not finished, not an error**.
    So is any 4xx (a missing signature, a changed agreement, a rate limit).
    Nothing about the answer is recorded (decision 0021): the counter sees the
    status and whether a visit was saved, never the request body.
  - **Not counted:** the demo site (decision 0049); a request refused before
    its site is known (a bad token, or a failure resolving it), because there
    is no site to count it against; and the counts of an organization that is
    deleted, whose rows go with it.
- **The table.** `check_in_counts (org_id, location_id, day, started,
finished, errors, updated_at)`, primary key `(org_id, location_id, day)`, a
  tenant table under RLS with its factory. Counts, never names, answers or
  visit ids. Not evidence: a row's sums are added to in place, so it is not
  append-only.
- **No write on a check-in's path.** Each answer adds one to a sum in memory
  as it goes out (`onSend`, no I/O, never throws). A timer writes the sums
  every 60 seconds: one upsert (`ON CONFLICT ... started = started +
excluded.started`) per site per day, in that organization's own `withTenant`
  transaction. A failing request therefore costs no extra write, and a slow or
  failing database delays the counts, never a visitor. Sums that could not be
  written are kept and added to the next write. Shutdown writes what is left.
  The cost of this: up to a minute of counts can be lost if the process dies,
  and several instances each write their own sums (the upsert adds them).
- **One reviewed definer function.** `app.check_in_record(p_through date)`,
  owned by `app_resolver`, listed in the definer-functions invariant, returns
  one row: the sums of started, finished and errors across every site but the
  demo for the 30 days ending `p_through`, and how many sites had a start in
  them. No row, no site id, no single day.
- **The page `/record`.** Public, English (decision 0043), with every
  string in `RECORD_TEXT` as an `{ en, es }` pair kept whole by a test and
  each Spanish line marked `// es: needs a native read`. It shows the 30 full
  days (UTC) ending yesterday: Started, Finished, Ended on a server error,
  the dates, and "Updated daily". Each instance reads the sums once a day and
  keeps the page until the day changes; the browser may keep it an hour. A
  failed read answers 503 with "could not be read just now", never old
  numbers. It is in the page registry (sitemap, `/llms.txt`) and the routes
  invariant, rate-limited at 60 a minute per address like the comparison
  pages.
- **When it publishes.** Until there are at least 1,000 starts in the window
  it says, in the owner's words, "We publish this once there are at least
  1,000 check-ins in 30 days." It also waits until at least **5 sites** have
  a start in the window. With one or two sites the total would be that site's
  own numbers; five keeps any one site from being read from it. The count of
  sites is used for this and never printed.
- **Not an uptime promise.** The page says it is a count of what happened,
  not an uptime figure and not a promise about any day to come. It shows no
  percentage, no "nines" and no target. The status page (on /support) stays
  the place for live state.
- **Indexing (proposed by the session; the owner did not say).** Indexed and
  in the sitemap, like every registry page: it is a page about how the product
  works that a buyer may search for, and it carries no customer data. **Not in
  the footer** (`footer: false`) while it says "We publish this once…": a
  footer link to a page with no numbers yet would read as filler. Add it to
  the footer under Product once it publishes.

**Rejected:**

- **An upsert on every request.** It adds a database round trip to every
  check-in and a second write to every failing one, which is the load a
  struggling database can least afford.
- **Counting from the visits table and the audit log.** Finished could be
  counted that way, but a 500 leaves no row, so errors would be invisible:
  the number that matters most would be missing.
- **"Started" as the form loading.** A kiosk loads the form once for a whole
  shift, and a phone reloads it, so started could be below finished.
- **A per-day table on the page.** A single day across all sites, on a quiet
  day, can be one site's numbers. The page shows the 30-day sums.
- **Hiding the numbers when one site is most of the total.** With at least
  five sites and no names, a reader cannot tell which site a large share
  belongs to; a dominance rule would add a second hidden number to explain.
  Revisit if a customer asks.
- **A Spanish page now.** The public site is English (0043); the Spanish
  waits in `RECORD_TEXT` for a native read.
