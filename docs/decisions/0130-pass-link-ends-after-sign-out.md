# 0130 A visitor's pass link ends 24 hours after sign-out

**Status: Proposed (December 28, 2026)**, a fix from the review of PR 4. It
amends 0058 and 0094 where they say an unknown pass gets 404 (now 410, below),
and 0094's rule for the pass copy kept on the phone (Lowry, December 28).
Decisions 0021 (retention) and 0081 (the pass as a badge) stand as they are.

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
- **The copy kept on the phone follows the same cutoff** (Lowry, December
  28; it replaces 0094's "deleted when the visit ends"). The copy
  (`entrisa:phone:pass:<token>`) now holds a signed-out pass too, with the
  site's sign-out time, from a pass answer (the pass page, or the check-in
  page's check of a pass the phone holds) or the phone's own sign-out once
  sent (from the page, or later from the kept queue). It is deleted 24 hours
  after that sign-out by the phone's clock, checked when the pass page opens
  and on every run of the phone's existing cleanup and send (`sendWaiting`,
  on page open, signal back, focus and its timer), whichever comes first; so
  with no signal too, since the time is with it. Only the pass's token is then
  remembered (`entrisa:phone:passended:<token>`), so the page shows the
  expired screen with no signal. On the site's 410 the copy goes at once and
  the expired page shows. A copy of a visit not signed out is never deleted
  by this (0094's 7 days after sign-in stays), nor is a copy whose sign-out
  the phone does not know, and the kept sign-ins and sign-outs waiting to be
  sent are never touched. Within the 24 hours, with no signal, the page shows
  the signed-out pass as the site last showed it.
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
And the kept copy: signed out, it is kept with the sign-out time and shows
with no signal an hour on; 24 hours and a minute on, with no signal, it is
gone and the page says expired; it goes on the phone's next sync without the
pass page; the check-in page forgets a pass the site answers 410 for, and
its copy, rather than offering "You're signed in here"; an open visit's copy
survives two days with no signal, and a
sign-out kept to send is untouched. With the phone's cutoff removed, or its
call in the sync, the matching tests fail.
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
