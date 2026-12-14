# 0078 Packs after sign-up: a preview, updates the owner applies, and three editor gaps

**Status: Accepted (owner, December 14, 2026).**

**Problem:** A new customer picks an industry pack at sign-up without seeing
what their visitors will be asked. Once they sign up, the pack is copied into
their account and is theirs (architecture: Evidence), so when we improve a pack,
existing sites never hear about it. And three edits owners ask for were missing
or awkward: copying a visitor type, reordering questions, and renaming a details
field such as "Company".

**Decided:**

- **"See what visitors will see" on sign-up.** Under the pack choice, once a
  pack is chosen, a link opens that pack's visitor screens in a new tab, in the
  lean or full setup chosen on the form. It is not a step and not counted by
  the ten-minute setup (decision 0012); the new tab keeps the sign-up form as
  typed.
  - _What it is:_ a preview that writes nothing, built from the pack file alone:
    `GET /api/packs/:packId/preview` returns the same `EntryConfig` a site set
    up from that pack would give a phone, and
    `POST /api/packs/:packId/preview/visits` runs the same answer checks as a
    sign-in (`checkAnswers`, `stopMessage`) in memory and returns the pass,
    marked PREVIEW. There is no site, no database read and no write; it works
    with the live demo off. Both routes are public, rate-limited (60 a minute)
    and limited to the packs sign-up offers.
  - _Why not a demo per pack:_ the live demo (0049) is one made-up site behind
    `DEMO_ENABLED`, wiped nightly and capped. A demo site per pack would mean
    more made-up sites, each with its caps and wipes, and still nothing when the
    demo is off. A preview from the pack data is simpler, writes nothing, and
    cannot drift from the pack: the API suite checks, for every offered pack in
    both setups, that the preview's types, questions, documents, agreements and
    content hashes equal those of a site created from it.
  - The screens are the visitor's own `EntryPage` in preview mode, the same
    mode as the staff preview (0057): a banner naming the pack ("Preview: …
    Nothing is saved."), a note in place of each document upload, and nothing
    kept on the phone. The site name is left blank: there is no site yet.
- **Each site records what it started from.** A new table, `pack_baselines`:
  one row each time pack content reaches a site (at sign-up, and on each
  applied update), with the pack id, version, setup and the content itself. The
  newest row is the site's starting point. Rows are added, never changed
  (CLAUDE.md rule 2).
  - _Why the content, not just the version:_ pack files keep their latest
    version and no other. To say what changed, the old content has to be kept somewhere, and
    the site's own record is the honest place.
  - _Existing sites (the backfill):_ migration 0037 takes the pack id and version
    from each site's first `pack.applied` audit entry, with content and setup
    left empty. The content cannot be worked out from the version: the pack
    history shows the general pack changing three times at version 1, and the
    food pack twice at version 3. A site with no such entry gets no row.
  - _How unknown is treated:_ a site whose starting content is not recorded is
    "unknown". Setup offers it no pack update (it shows no card), because any
    difference between the pack and the site could be the owner's own edit and
    we would be guessing. Its owner can still change anything by hand. The pack
    update page, if opened, says so in plain words.
- **A pack's version names one content.** `version` was already required by
  the `Pack` schema. The pack invariants now also hold a lock
  (`apps/api/test/invariants/pack-versions.json`: each pack's version and a hash
  of its agreements and visitor types). Changing that content without raising
  the version fails, and so does a new pack or version until its lock line is
  added; the failure prints the line. Names and descriptions are not in the hash:
  they never reach a site.
- **"Pack update available" in Setup.** When the site's pack has a higher
  version than its starting point, Setup shows a card above its sections; "See
  what changed" opens the list. Nothing is applied until someone taps "Apply
  update". The list is the difference between the starting content and the
  pack now (same setup), checked against the site as it is:
  - something the pack adds (a visitor type, question, agreement, or an
    agreement a type signs) is added, unless the site already has one by that
    key ("Your site already has one by this name");
  - something the pack changes (an agreement's wording or reuse rule, a
    question, a type's name or documents) is changed where the site still
    has the pack's earlier version. Where the site changed it itself, the
    site's own is kept, and the list says so;
  - something the pack removes stays on the site: an update never removes;
  - a change that would leave the site's questions invalid (a condition on a
    question the site removed) is not made, and the list says why.
  - _Applied as new rows:_ new wording is a new agreement revision; past
    signatures keep pointing at the words signed. A reuse rule is a setting,
    changed in place, as in the agreement editor (0035). New questions go into
    the type's question list next to where the pack has them. A new
    `pack_baselines` row records the version applied, and one `pack.updated`
    audit entry lists every change with what was done with it.
  - _One at a time:_ applying locks the organization row; the request names
    the versions shown, and anything else is refused (409
    `pack_update_changed`), so a second tap or an update that moved on applies
    nothing.
  - A new version that changes nothing in this site's setup (the lean setup
    leaves most of a pack out) is not offered.
- **Owners and admins apply updates.** They are the people who can already
  make every one of these changes by hand in Setup (the content editors are
  owner and admin routes), and the staff preview is theirs too (0057).
  Restricting it to owners would protect nothing an admin cannot already do.
  Plain staff see no card and are refused by the API.
- **The editor gaps.**
  - _Duplicate a visitor type:_ missing; built. "Make a copy" on a type's page
    copies its questions, documents and agreements (the same agreements, linked
    in the same order, not copies of them), named "… (copy)" / "… (copia)"
    within 80 characters. The copy is not shown to visitors until "Show this
    visitor type" is ticked, so two identical types never appear on a phone
    while the copy is being changed. The button waits while there are unsaved
    changes: the copy is of what is saved.
  - _Reorder questions:_ existed, but each question had to be opened first. The
    question list now has up and down buttons on each row too.
  - _Rename a field label per site:_ question labels were already the site's
    own. The visitor details fields were not. A site can now rename two of
    them, in English and Spanish: "Company" (a carrier, a farm) and "Who are you
    here to see?" (a dock office). Names, email and phone keep ours: their
    meaning does not change from site to site. A Spanish visitor at a site
    with no Spanish name for a field sees our Spanish, not the site's English.
    Stored as `organizations.field_labels`, a setting, not evidence: a visit
    records what was typed, never the label.

**Rejected:**

- _Keeping each pack version's file (packs/history/…)._ It makes every pack
  change a code-shaped change and still says nothing about what the site
  actually got (lean or full, at what time).
- _Applying updates automatically, or per change with checkboxes._ The first
  breaks the promise that a pack update never changes a live site on its own.
  The second adds a decision per line for the common case, where the answer is
  "take the pack's"; the owner's own edits are already protected.
- _Comparing an unknown site with the current pack._ Every owner edit would show
  as a pack change.
