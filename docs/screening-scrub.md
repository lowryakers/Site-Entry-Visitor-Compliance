# Stored screening answers: the check and the scrub

Decision 0021 says a screening answer is kept as "passed", never the answer.
Migration 0011 was meant to rewrite the answers stored before then. It changed
**zero rows**: migrations run as the owner role with no tenant set, and
row-level security is forced on every tenant table, so the owner saw no visits
(and no visitor types). Migration **0031_screening_scrub** runs the same
rewrite with RLS lifted for its own transaction (decision 0068).

Whether production holds any such answer depends on whether visits existed
before 0011 was applied there. The check below answers that, read-only.

## 1. Count, read-only (before merging 0031)

PR #101 added the count to `release`, the pre-deploy, before migrations,
until 2026-12-31. Production's deploy log shows it as lines starting
`screening check`, then `SCREENING CHECK: NONE STORED | STORED | REFUSED |
ERROR …`. `src/db/screening-check.ts` runs it in one `READ ONLY` transaction
and rolls back. It prints counts and first/last sign-in times only: never an
id, name, email, answer or URL.

Release connects as the owner role. That role is NOBYPASSRLS under forced
RLS, so the check runs `SET LOCAL ROLE app_resolver` (BYPASSRLS, NOLOGIN;
it already has SELECT on visits and visitor types) for that transaction only.
A login that can do neither is refused rather than shown a false 0.

This PR (#98) removes that release hook along with adding the scrub, so the
deploy that applies 0031 no longer prints it. Running `runScreeningCheck`
by hand afterwards, as the owner or a superuser, must print
`visits still holding a screening answer: 0`.

What the lines mean:

| Line                                                         | Meaning                                                                                                                                                    |
| ------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `0011 applied at …`                                          | When production ran 0011.                                                                                                                                  |
| `visits: N (M signed in before 0011 was applied)`            | M = 0 means 0011 had nothing to change; the no-op cost nothing.                                                                                            |
| `visits still holding a screening answer: N`                 | What 0031 will rewrite, with the first and last sign-in. **PASS** when 0.                                                                                  |
| `… an answer to a question no longer on its visitor type: N` | Old visits answering a question since edited or removed. The key match cannot tell if it was a screening question, so 0031 leaves these; a person decides. |

## 2. Audit of every migration (0001–0030)

Every top-level `UPDATE`, `DELETE`, `INSERT` and `MERGE` outside a function
body, and every function that changes data:

| Migration                                                                                                                                                      | Statement                                                                                | Ran under forced RLS with no tenant? | Impact                                                                                                                              | How verified                                                                                                                                                                                                               |
| -------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------- | ------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 0011_retention                                                                                                                                                 | `UPDATE visits SET answers = …` (screening answers become "passed"; reads visitor_types) | **Yes: changed 0 rows**              | Any visit stored before 0011 was applied still holds its raw screening answer and label. Corrected by 0031. Count: the check above. | `test/db/screening-scrub.test.ts`: migrations 0001–0010, old-shape visits in two orgs, then 0011–0029 through the real runner; every visit keeps its xmin (never rewritten) and the check counts the answers still stored. |
| 0003 `DO $$ … $$`                                                                                                                                              | grants and ownership only                                                                | n/a: no data                         | none                                                                                                                                | read                                                                                                                                                                                                                       |
| 0003, 0007, 0011, 0012, 0015, 0019, 0021, 0022, 0026, 0027, 0028: data changes inside functions (purges, outbox, stale visits, reminders, demo, storage moves) | `UPDATE` / `DELETE` / `INSERT` in function bodies                                        | No: run later, not by the migration  | none                                                                                                                                | catalog: every `app` function that changes data is `SECURITY DEFINER`, owned by `app_resolver` (BYPASSRLS); their own suites run them against real rows                                                                    |
| `ALTER TABLE … ADD COLUMN … DEFAULT` (e.g. 0011 `retention_years`)                                                                                             | DDL                                                                                      | No: DDL ignores RLS                  | none                                                                                                                                | read                                                                                                                                                                                                                       |

0011's is the only top-level data statement in 0001–0029 that ran under forced RLS; 0030's lifts it.
`test/invariants/migration-data-changes.test.ts` now fails on any new one that
runs with RLS forced on a table it names.

0030_subscription_price (#95, merged after this audit was first written)
lifts RLS on `subscriptions` around its backfill and passes the invariant; its
own test checks the rows changed.
