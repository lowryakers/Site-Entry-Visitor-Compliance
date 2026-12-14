# 0048 At the daily upload limit, the visitor goes on without the file

**Status: Accepted** (owner, December 11, 2026: "Continue without it" and have
the visit flagged for staff; at sites that block missing documents, the
visitor is sent to staff).

**Problem:** #53 capped the files a site takes in a day (`DOCUMENTS_MAX_PER_DAY`).
A contractor who reached the end of check-in with a new certificate on a day
the site was full got "This site has taken all the documents it can today" on
the last step, and nothing they could do there got them in.

**Decided:**

- **Back to the document, with a way on**, where the site does not block missing
  documents. The sign-in answers 429 `too_many_uploads` as before, with
  `canContinue: true`. The phone takes the visitor back to the first document
  step with a new file, says why, and offers one button: "Continue without it".
  The next refused file, if any, gets the same choice; then the visitor is
  signed in at once, with the signatures already given.
- **The retry says what was refused** (`uploadsRefused` in the sign-in). The
  server honours it only where the site does not block missing documents, and
  only when the site really is at its limit at that moment (the same count as
  the cap). Otherwise it is ignored. So claiming the limit cannot be used to
  skip a document.
- **At a site that blocks missing documents, a refused file still blocks.**
  Owner decided 2026-12-11: at sites that block missing documents, a refused
  file still blocks; the visitor is sent to staff. The 429 carries
  `canContinue: false` and the phone says "This site can't take any more files
  today. Please see staff to finish checking in.", with no way on. A claim sent
  anyway is ignored: the sign-in is blocked and audited exactly as any missing
  document there.
- **Flagged for staff.** The visit keeps the refused kinds
  (`visits.uploads_refused`, migration 0020, set once at sign-in) and the
  sign-in audit entry lists them. On site shows "Insurance not stored: check
  it"; the visit page says the daily limit was reached and offers "Add file"
  (decision 0045) to add it later.

**Rejected:**

- **Signing them in without the file automatically:** the visitor would not
  know the site had nothing on file for them.
- **Raising or waiving the cap for this visitor:** the cap exists to stop
  abuse of storage; one visitor at a time past it is exactly the abuse.

**Not changed:** the CSV and PDF exports still show the document as not given;
the audit log and the visit page say why.

**Rollback:** migration 0020 is forward only, like every migration here. To
undo it, a later migration would drop the column; no code before this one
reads it.
