# 0130 A visitor's pass link ends 24 hours after sign-out

**Status: Proposed (December 28, 2026)**, a fix from the review of PR 4. It
amends 0058 and 0094 where they say an unknown pass gets 404 (now 410, below).
Decisions 0021 (retention), 0081 (the pass as a badge) and 0094's copy kept on
the phone stand as they are.

## What was wrong

The pass link (`/e/:entryToken/pass/:passToken`, read through
`GET /api/entry/:entryToken/passes/:passToken`) showed the visitor's name,
company, host, visitor type, site and times for as long as the visit existed:
until retention deleted it, 1 to 7 years later. Nothing about the pass checked
`signed_out_at`. Pass tokens were written whole to the request log before 0123,
so a link copied from a log stayed a window onto that person's visit.

## Decided

- **A pass link works until 24 hours after its visit signs out**, by any
  method (the visitor's own, staff, the site's automatic one at the end of
  the day, "replaced" by a newer sign-in, or a sign-out kept with no signal),
  on the server's clock: a visit's pass is live while
  `signed_out_at IS NULL OR signed_out_at > now - 24 h`. A visit that has not
  signed out keeps its pass however long it stays open. The 24 hours lets a
  visitor reopen the page that evening to check their times.
- **After that, an ended pass and a pass that never existed get one answer**:
  `410` `{ "error": { "code": "pass_ended", "message": "This pass has expired.
Sign in again at the site.", "id": … } }`, with the same headers apart from
  the date and request id. The cutoff is a condition of the one lookup
  (`livePass` in `src/domain/visits.ts`), not a second step: an unknown token
  and an ended one take the same query, find no row, and throw the same error,
  so neither the answer nor its timing tells them apart.
- **Every route under the pass uses it**: `GET` the pass, `sign-out`,
  `offline-sign-out` and `uploads/retry`. A sign-out of a closed visit already
  changed nothing; past the cutoff it answers 410 and still changes nothing. An
  upload retry for a visit that signed out less than 24 hours ago still works,
  as before (0058 never stopped one at sign-out); past that it is 410. A retry
  naming another visit's upload through a live pass is still 404.
- **The page says "This pass has expired"** (English and Spanish, in the
  visitor screen style, `pass.ended` and `pass.endedBody` in `i18n/en.ts` and
  `es.ts`), with nothing of the visit on it: no name, company, host, site,
  documents or times. A link that never existed shows the same page, since the
  site's answer is the same.
- **The copy kept on the phone (0094) never shows against this answer.** The
  page treats `pass_ended` as it treated `not_found`: the copy is deleted and
  the expired page shown. With no signal the copy still shows on that one phone
  as 0094 says, until the phone next hears from the site or 7 days after
  sign-in, whichever is first; it was kept while the visit was open, on the
  visitor's own phone, and the server never sends it again.
- **No migration.** The pass is read inside the site's tenant transaction
  (`withTenant`), not through a `SECURITY DEFINER` function, so the list in
  `test/invariants/definer-functions.test.ts` is unchanged.

## What stays as it was

Visit records, the visit log, the auditor's view, certificates, retention
(0021) and the audit log. Only what a pass token can read or do changed.

## Tests

`apps/api/test/api/pass-link-end.test.ts` moves the server's clock (no
sleeps): one hour after sign-out the pass shows; 24 hours and a minute after
each of the four sign-out methods, every route under the pass answers 410 with
no name, company, host or site in the body; a visit never signed out still
works 400 days on; an ended pass and an unknown one get the same status, body
and headers on every route; the visit row is unchanged. With the cutoff removed
the 24-hour and same-answer tests fail. `apps/web/e2e/pass-ended.spec.ts`, in
English and Spanish: the pass shows while open and again after sign-out; given
the site's 410 the page says it has expired, shows none of the visit, has
deleted the phone's copy, passes axe and does not scroll sideways at 320px.
A browser test cannot move the server's clock, so it sends the pass's request
to the real API with a token it never issued, whose answer the API test proves
is the ended one's.

## Rejected

- **404 for an ended pass, like an unknown one.** Equally indistinguishable,
  but 410 says "gone" to the browser and to anything caching it, and the page
  can say "expired" rather than "not valid" to a visitor whose link did work.
- **A shorter window (end of the visit's day).** A visitor signing out at
  11:50 PM would lose the page minutes later; 24 hours is simple to say.
- **Blanking only the name and keeping the rest.** Company, host and site
  together still say who was where.
- **Deleting or rotating the token at the cutoff.** That writes to a visit
  record to change what a link reads; a condition on the read does the same
  and leaves the record as it was.
