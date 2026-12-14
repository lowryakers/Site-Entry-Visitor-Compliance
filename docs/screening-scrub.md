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

`pnpm --filter @app/api screening:check` opens one `READ ONLY` transaction,
prints counts and the first and last sign-in time of affected visits, rolls
back and exits. It never prints a URL, a password, an id, a name or an answer.
It refuses a login that RLS applies to, rather than print a reassuring 0.

It runs as a one-off job inside Railway, the same way the restore job does
(docs/restore-test.md). Nothing is opened to the internet and nobody copies a
connection URL.

1. In the Railway project: **New** → **GitHub repo** → this repo, branch
   `fix/rls-noop-migrations` (the script is not on `main` until the PR merges).
   Rename the service `screening-check`. **No domain, no TCP proxy.**
2. In its **Settings**:
   - **Config-as-code → Railway Config File:** `/railway.screening-check.json`, if offered.
   - Check each, and set by hand any that differ:
     - Build command `node --version`
     - **Pre-deploy command empty** (if it shows `pnpm --filter @app/api release`, clear it: that would run migrations)
     - Start command `pnpm --filter @app/api screening:check`
     - **Healthcheck path empty**
     - Restart policy **Never**
3. **Variables, as a reference only.** Never paste a value.
   - `SCREENING_CHECK_URL` = `${{Postgres.DATABASE_URL}}`

   The job switches the database name to `site_entry` itself
   (`SCREENING_CHECK_DATABASE` overrides it).

4. **Deploy and read the logs** of `screening-check`. The last line is
   `SCREENING CHECK: NONE STORED` or `SCREENING CHECK: STORED`. Send the lines
   above it; they hold counts and dates only.
5. **Delete `screening-check`** the same day. Until then it redeploys on every
   push to its branch.

What the lines mean:

| Line                                                         | Meaning                                                                                                                                                    |
| ------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `0011 applied at …`                                          | When production ran 0011.                                                                                                                                  |
| `visits: N (M signed in before 0011 was applied)`            | M = 0 means 0011 had nothing to change; the no-op cost nothing.                                                                                            |
| `visits still holding a screening answer: N`                 | What 0031 will rewrite, with the first and last sign-in. **PASS** when 0.                                                                                  |
| `… an answer to a question no longer on its visitor type: N` | Old visits answering a question since edited or removed. The key match cannot tell if it was a screening question, so 0031 leaves these; a person decides. |

After 0031 is deployed, running the job again must print
`visits still holding a screening answer: 0`.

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
