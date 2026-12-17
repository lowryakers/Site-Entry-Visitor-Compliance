# 0093 visits.answers stays: the other questions' answers, screening kept as "passed"

**Status: Accepted (owner, December 17, 2026).** No migration, no
change to what is written or read.

**Question:** decision 0021 keeps a screening answer as "passed", never the
answer. Does `visits.answers` (migration 0002) still hold any screening answer,
and should it be emptied or dropped?

**What it holds:** the questions as they were asked, with what was kept of each
answer, one element per question shown:

| Question                                  | Element                                           |
| ----------------------------------------- | ------------------------------------------------- |
| Screening (yes/no with an allowed answer) | `{key, label, answer: null, screening: "passed"}` |
| Yes/no, not screening                     | `{key, label, answer: "yes" \| "no"}`             |
| Text                                      | `{key, label, answer: "<text>"}`                  |
| Choice                                    | `{key, label, answer: "<value>", answerLabel}`    |
| Optional, left blank                      | `{key, label, answer: null}`                      |

A screening answer that stops entry creates no visit: the stop is one
`visit.blocked` audit row with no question and no answer (decision 0091).

**Who writes it:** one function, `checkAnswers` in `apps/api/src/domain/visits.ts`,
called by `signIn` (the QR poster, "Welcome back", the kiosk, the invite at the
gate; one insert). The screening check at the questions (decision 0091) and the
previews write no visit. The kiosk sign-in with no signal (#137, decision 0090) and the open PRs #148 and #150 (`offline-sign-in.ts`) insert through the
same `checkAnswers`, refuse a request that carries a screening answer, and fill
each screening question as passed. Nothing else updates the column. Paper sheets never become a visit
(decision 0087).

**Who reads it:** the staff visit detail (`staff.ts`, shown on `VisitPage`),
the CSV export, the PDF audit packet and the records export. The daily log
emails never select it, and the nightly seal leaves it out (migration 0039).

**What was counted (December 17, 2026):** a local database only, never
production. Main's whole API suite (2,019 tests) was run to seed it through
every path, and then the offline suites of #148 and #150. Each count was taken
in one read-only transaction that bypassed row-level security. Only counts and
key names were printed.

| Count                                                              | Main            | Offline (#148 / #150) |
| ------------------------------------------------------------------ | --------------- | --------------------- |
| Visits (QR 768, kiosk 4, invite 7, demo 8)                         | 787             | 223 / 220             |
| Visits with no answers (76 of them test factory rows)              | 78              | 0 / 0                 |
| Visits with answers null (the column is `NOT NULL`)                | 0               | 0 / 0                 |
| Answer elements                                                    | 1,047           | 672 / 663             |
| Kept as `screening: "passed"`, answer null                         | 471             | 446 / 440             |
| Text answers / non-screening yes/no / choices                      | 282 / 189 / 105 | not split             |
| Elements with any other key, or an answer of another JSON type     | 0               | 0 / 0                 |
| Screening answers still stored (`runScreeningCheck`)               | 0               | 0 / 0                 |
| A yes/no answer under any screening question's key in the same org | 0               | 0 / 0                 |
| Old answers to a question no longer on the visitor type            | 0               | 0 / 0                 |

The 0031 scrub's own test database still holds its four deliberate "decide by
hand" visits. That is the case 0031 leaves for a person to decide, and it is
not product data.

**Decided:** `visits.answers` stays as it is. It holds what the site asked and
what it may keep. The staff screens and the exports show it. No screening
answer is in it, and no writer can put one there. Dropping it would remove the
site's own non-screening questions from the visit record and the audit packet.

**How it stays true:** `apps/api/test/unit/screening-answers-kept.test.ts`
walks every way through every visitor type of every pack, plus a site's own
questions (conditional, optional, either allowed answer). It checks every
record `checkAnswers` would store: a screening question is only "passed".
The single-path tests stay too: `test/api/retention.test.ts` ("screening
answers are kept as passed") and the invite at the gate in
`test/api/invites.test.ts`.

**Caveats, and one question left open:**

- Production's count is `runScreeningCheck`, as printed in the deploy logs
  before 0031 (`docs/screening-scrub.md`). It was not read for this note.
- The check matches on a visitor type's current questions. A yes/no question
  that later became a screening question would make its older answers look
  stored, a false alarm. None was seen.
- The setup editor lets an owner make a screening question optional. A visitor
  who leaves it blank is let in, and the record keeps `answer: null` without
  "passed". No answer is kept, but the gate can be skipped. Whether a
  screening question may be optional is a separate decision.

**Rejected:** emptying or dropping the column. There is nothing to scrub, and
the other answers are part of the visit record that the staff screens and
exports show.
