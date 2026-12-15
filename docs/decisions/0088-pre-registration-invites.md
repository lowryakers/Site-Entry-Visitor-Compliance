# 0088 Pre-registration invites

**Status: Accepted (owner, December 14, 2026)**, as PR-Q of the December 14
build plan. Migration `0043_invites.sql`.

Wording clarified (owner, December 15, 2026): all of a type's questions are on
one screen; each is answered on its own.

**Problem:** a contractor or visitor the site expects still does the whole
first visit at the gate: details, a certificate photo, every agreement read
and signed on a phone at the door. The host knew they were coming days ahead.

## Decided

### Staff send an invite

- **Four things:** the visitor's name (one field; the visitor corrects it
  later), their email, the visitor type and the day. The day starts as today,
  and a site with one visitor type has it chosen, so an invite is name, email,
  Send. Optional and last: the email's language (the staff screen's own by
  default).
- **Any staff member can invite**, as a host would. The host is the person
  inviting: on the site's host list when their email is there (then emailed at
  arrival, as any host), else by name.
- **The link** (`/i/<token>`, 192 random bits) is in the email only. The row
  keeps its SHA-256 hash, as booking links do (decision 0047). The email row's
  data, which holds the link, is cleared once sent, as for sign-in links. The
  request log shows `/i/[redacted]` and `/api/invites/[redacted]`. The page
  takes the token out of the address bar once read.
- **It ends at the end of the day after its date**, in the site's time zone.
  Staff can cancel it before then. Canceled, used or ended, the link says so
  and takes nothing (410 `invite_ended`).
- **Limits:** a day from today to 90 days ahead; 200 invites a site per day;
  names refuse web addresses; the demo sends none.
- Staff see yesterday's invites and later, each as Invite sent, Ready,
  Arrived (with a link to the visit), Canceled or Ended. The Invites screen is
  a nav item for every staff member.

### The invite page

- **Details** (name pre-filled, the email shown and fixed, company and phone
  optional), then **each document** the type asks for (the same document step
  and the same direct-upload path to the private bucket as at the gate,
  decision 0058, upload scope `invite`), then **each agreement**, signed as at
  the gate. The last signature saves everything. Opened again, the page says
  "You're ready" and offers to change the details.
- **No screening questions.** The page neither shows nor takes them. Its
  request is strict, so a request with answers is refused, and no invite
  contract has a field for one (a test walks every `Invite*` schema, including
  any added later).
- **What is stored:** the details on the invite row; each signature in
  `invite_signatures` (append-only, the same columns and the same wording-hash
  trigger as `signatures`); each certificate as a document of the person, with
  its token, exactly as one added at the gate. A file the bucket has not
  confirmed is sent again (503), never waited on in the background: the
  visitor is not at the gate.
- **What the phone keeps:** the details (as after a sign-in, decision 0035),
  and the invite's token, type, host, day and certificate tokens. Never an
  answer.

### At the gate

- **Recognised by the phone, not by a lookup.** The visitor scans the poster
  with the phone that opened the invite. "Welcome back" (decision 0081) sees
  the details and the invite: "Welcome, Ana. You're expected. You signed the
  site's agreements before arriving." It asks the site
  (`POST /api/entry/:token/invite`) whether the invite is this site's, still
  open, and which agreements it covers. Ended, the phone forgets it. Another
  customer's invite is invisible here, and the phone keeps it for that poster.
  Nothing is looked up by name or email at the gate.
- **The questions are asked fresh every visit, each question answered on its
  own, with no pre-filled answers and no single tap for all of them**
  (decisions 0021, 0081). A screening answer that stops entry stops it. The invite stays
  open, and the visit stores only "passed".
- **The visit takes the invite's signatures as its own.** At Sign in, for each
  current agreement the visitor did not sign now, the invite's signature
  becomes a row in `signatures` for this visit: the same name, mark, language
  and wording hash, the time it was signed (before arrival, never the arrival
  time), and `signed_before_arrival = true`. So the record, the export and the
  auditor packet show it the way they show a signature made at the gate, and
  the visit page adds "Signed before arrival, through the invite". A change is
  a new row: the invite's own rows are never edited.
- **Checked again at sign-in, never trusted from the phone:** the same site,
  still open, the same email, the same visitor type. A visitor who chose Edit
  and another type signs that type's agreements, and the invite stays open.
  Wording changed since: shown again to sign. An ended invite, or someone
  else's email: refused as `invite_ended`, and the phone goes on as an
  ordinary visit. The invite is then marked arrived, linked to the visit, and
  locked while that happens, so one invite makes one visit.
- **Never on a kiosk.** A shared tablet keeps nobody's details, so it never
  reaches "Welcome back", and the server ignores an invite there.

### Budget (decision 0012)

`INVITED_BUDGET`: an invited visitor at the gate takes **at most 3 actions on
at most 2 screens, and at most 1 action beyond the screening questions**.
The owner accepted this rule (December 14, 2026) as what "at the gate within 3
actions" means while screening has each question answered on its own, with
no pre-filled answers and no single tap for all of them. The eval uses the
starter guest (one screening question): 2 actions. A type with more
questions takes one more action per question (as `RETURNING_BUDGET`, decision
0081). No other budget changes.

### Retention

An invite that never became a visit (canceled, or nobody came), or whose visit
was purged, goes 90 days after its date, its signatures first
(`purge_expired_records`, the body from 0028 plus that step). A used invite is
kept while its visit is. `invite_signatures` is outside the records seal
(decision 0082), like bills of lading: an unused invite's rows go inside the
record period, and a used invite's are sealed as the visit's own signatures. A certificate added through an invite is a document
of the person and is kept and purged like any other: until the site's period
passes with no visit relying on it.

### Code size

The invite page is its own download. The booking pages, the invite page and
"Page not found" now sit behind one small router file, so the first download
only knows those paths exist. What a phone holding an invite needs at the
gate is in the existing "Welcome back" file. The first download is the same
size as before: 87.96 KB gzipped of 90 (564 bytes smaller uncompressed).
`check-initial-chunks` now also proves no invite text is in it.

## Rejected

- **Recognising the visitor at the gate by name or email.** Anyone who knew a
  visitor's email could then use the signatures made in their name.
- **Answering the screening questions in the invite.** Decision 0021, and the
  owner's ruling with 0081: asked fresh, at the gate, every visit.
- **Creating the visit when the invite is filled in.** A visit is someone on
  site. The on-site list, roll call, counts and webhook all rely on that.
- **Pointing the visit at the invite's signatures (a coverage row) instead of
  copying them.** Every reader of a visit's signatures (the record, exports,
  the auditor packet, reuse) would need a new case. A copy with its true time
  and a mark is the same evidence, in the one place those readers look.
- **Turning on scheduling (decision 0047).** `SCHEDULING_ENABLED` is
  unchanged. Invites reuse its patterns (hashed link tokens, a narrow
  `SECURITY DEFINER` resolver, the visit link kept on the invite row) and none
  of its code paths.

## Not decided here

- **The site's safety video before arrival** (the owner's item 2 of December
  14). Neither main nor any open PR has a visitor safety-video step to reuse.
  The owner chose (December 14, 2026) to build it in its own PR (PR-Q2) after
  this one, as a step in the invite page and the gate flow. Those flows are
  steps in a list, so a video step slots in without rework.
- **A different phone at the gate.** The visitor opens the email's link on
  that phone first (the page says so). Otherwise they sign in as on any first
  visit.
