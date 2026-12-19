# 0106 Per-location permissions

**Status: Proposed (December 18, 2026).** Builds on decisions 0022 (roles) and
0095 (adding a location). Amends 0022 in one way: an admin or staff member
can be given some of a site's locations instead of all of them. Everything
else in 0022 stands.

## What was missing

A site with two buildings had one team for both. The dock supervisor at Dock B
saw Plant 1's visitors, could sign them out, and could export their records.
Most sites have one location and never need this, so it has to stay out of
their way.

## Decided

- **Data.** `user_locations` (migration 0060): one row per person and location
  they may see, with composite foreign keys to `users` and `locations`, unique
  per person and location, under the usual tenant policy. **No rows means every
  location**, which is how everyone starts.
- **Who.** Owners always have every location and cannot be given fewer; rows
  stored for one are ignored, and making someone an owner removes theirs. The
  Entrisa helper (decision 0074) is org-wide. Admins and staff can be given some
  locations once the site has two or more; **a site with one location always
  behaves as every location**, whatever is stored.
- **Who sets it.** People who have every location themselves (owners, and
  admins with no rows). An admin with some of the locations cannot change anyone's
  locations, their own included, so they can never widen access. Enforced
  twice: every team change is refused to them by the route rule below, and
  `setLocations` in `domain/team.ts` refuses again if the request runs in a
  scope.
- **Team screen.** At one location: unchanged, no location control at all. At
  two or more, inviting or editing an admin or staff member shows "All
  locations" (chosen) or "Specific locations" with a checkbox per location; at
  least one must be ticked. Owners show no choice. The list shows a scoped
  person's locations on a short line ("Locations: Dock B").

## How it is enforced

Worked out **once per request, on the server**, when the session is checked
(`http/user-auth.ts` → `userLocations`), from the database alone. No location id
from the browser is trusted.

1. **The database hides other locations' rows.** For a scoped person's request
   every handler runs inside their scope (`runInLocationScope`, attached to
   every `user` route in `http/access.ts`), and `withTenant` sets
   `app.location_ids` for each transaction it opens. A `RESTRICTIVE`
   `location_scope` policy on `visits`, `entry_points`, `roll_call_people`,
   `invites`, `bookings`, `paper_sheets`, `previous_records` and
   `pending_uploads`, `certificate_links` and `certificate_email_opt_outs`
   (decision 0099) hides rows at other locations. A restrictive policy is
   ANDed with `tenant_isolation`, so it can only narrow what an org sees: the
   tenancy invariant now allows exactly these and nothing permissive. With the
   setting unset (visitors, kiosks, jobs, auditor links, unscoped people) the
   policies match every row, as before. So the on-site list, the log, visit
   detail, sign-out, late documents, roll calls, entry points and QR posters,
   and the exports read only their locations, and **a visit at another
   location is "not found" (404)**, never "forbidden", so its existence is not
   revealed. Three reads that reach a location indirectly say so in SQL with
   `app.location_scope()`: refusals (by the entry point in the audit entry), the
   packet's refusal count, and a document download (by a visit it is on).
2. **Each route has a rule for scoped people** (`config.locations`):
   - `scoped`: allowed; the policies above limit it to their locations.
   - `first`: kept at the site's first location (scheduling, invites, the kiosk,
     paper sheets, previous records; decision 0095). Allowed when the first
     location is theirs, refused otherwise.
   - `all`: affects every location. Refused: "This applies to every location.
     Ask an owner, or an admin with all locations."

   **Undeclared, a read is `scoped` and a change is `all`**, so a change added
   later is refused to scoped people until someone decides otherwise. The
   changes open to them and the first-location routes are reviewed lists in
   `test/invariants/location-scope.test.ts`, which also fails if a table with a
   `location_id` is added without a `location_scope` policy (or a reviewed
   reason).

| Route(s)                                                                                  | Rule for a scoped person                         |
| ----------------------------------------------------------------------------------------- | ------------------------------------------------ |
| On site, visit log, refusals, visit detail, documents (GET)                               | Their locations; another location's visit is 404 |
| Sign out a visitor; add a late document (and its upload and retry)                        | Their locations; another location's visit is 404 |
| Roll calls: list, current, one, start, marks                                              | Their locations' people (below)                  |
| Roll call: finish                                                                         | Every location needed (403)                      |
| Entry points, QR page and poster, preview of an entry point                               | Their locations                                  |
| Exports: visits CSV and PDF, roll calls CSV, history                                      | Their locations                                  |
| Locations list                                                                            | Their locations                                  |
| Contractor certificate emails (Setup → Emails; a per-location setting, decision 0099)     | Their locations; another location is 404         |
| Request a feature (decision 0101): an email to Entrisa                                    | Allowed                                          |
| "Tell another plant manager" prompt (decision 0100): site-wide                            | Not offered; answering it needs every location   |
| Refer a plant (read, decision 0098)                                                       | Allowed                                          |
| Adding a location                                                                         | Every location needed (403)                      |
| Setup reads (content, branding, hosts, video, team list, …)                               | Allowed: they see Setup                          |
| Setup changes (visitor types, agreements, questions, rules, hosts, branding, video, team, | Every location needed (403)                      |
| emails, integrations, settings, auditor links, packs, paper-form drafts, setup help)      |                                                  |
| Kiosk, invites, scheduling, booking files, paper sheets, previous records                 | First location needed (403 without it)           |
| Billing, promotion codes, testimonial ask                                                 | Owners only, as before (owners are never scoped) |
| Sign out, `/api/me`, blank paper sheet PDF, procedure document                            | Allowed                                          |
| Visitor entry, kiosk entry, auditor links                                                 | Unchanged (not signed-in routes)                 |

## Roll call

A roll call stays **one list for the whole site** (decision 0018), with one
open at a time. Anyone can start it, and starting **always lists everyone on
site at every location**: the snapshot runs outside the scope (`siteWide`, the
one such place, pinned by the invariant), because an emergency list that
silently left out another building would be worse than none. A scoped person
then **sees and marks only the people at their locations**; their counts are
for their locations; marking someone elsewhere is "not on this roll call"
(404). **Finishing needs every location**, because it closes the list for
everyone; their screen says "Someone with all locations finishes the roll
call." and has no Finish button.

## On the screens

- On site and Roll call show "Your locations: Dock B" for a scoped person.
- Setup shows a scoped admin one notice: changes there apply to every location,
  so an owner or an admin with all locations makes them.
- Invites, Schedule and the tablet at the door are hidden for someone without
  the first location.
- `SessionInfo.user.locations` (`{ names, includesFirst }` or null) carries this
  to the browser for display only; the server never reads it back.

## Rejected

- **A filter in each query.** About thirty functions read visits; one forgotten
  `where` leaks a building. The policy covers code added later.
- **403 for another location's visit.** It confirms the visit exists.
- **Per-location roll calls.** Real, but a bigger change (one open list per
  location, finishing per location); left for later, as decision 0095 lists.
- **Letting a scoped admin manage people at their own locations.** Simple to
  ask for, hard to make safe (who may grant which location to whom); not now.

## Left open

- A scoped admin sees Setup controls that the server then refuses, with the
  notice at the top. Hiding each control is a larger change to every section.
- A job kicked off during a scoped request inherits the scope for the same org
  (the dispatcher sending queued email reads no visits, so nothing today).
