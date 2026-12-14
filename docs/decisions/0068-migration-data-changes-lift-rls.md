# 0068 A migration's data change lifts forced RLS for its own transaction

**Status: Proposed** (Dec 14, after PR #95's backfill found that a migration's
plain UPDATE changes nothing; awaiting Lowry).

Amends decision 0002 (tenancy). It does not replace it.

**Problem:** migrations run as the owner role with no tenant set. Row-level
security is FORCED on every tenant table (0001), so the owner sees no rows: a
plain `UPDATE`, `DELETE` or `INSERT ... SELECT` in a migration succeeds and
changes nothing. 0011's rewrite of stored screening answers did exactly that
(docs/screening-scrub.md).

**Decided:**

- A top-level data statement in a migration runs between
  `ALTER TABLE t NO FORCE ROW LEVEL SECURITY` and `ALTER TABLE t FORCE ROW LEVEL SECURITY`
  for every tenant table it reads or writes, all in the migration's own
  transaction, so no other session ever sees the table un-forced.
- `test/invariants/migration-data-changes.test.ts` enforces it for every
  migration, including ones added later. 0011 is the one known exception,
  listed there with the migration that corrects it (0031).
- A data fix is tested by building the database the way production was built
  (migrations up to the one before, rows in that era's shape, then the rest)
  and checking that the rows changed.

**Rejected:**

- `SET LOCAL row_security = off`: for a role without BYPASSRLS it makes a
  query that RLS would filter raise an error; it does not bypass anything.
- `SET LOCAL ROLE app_resolver` (BYPASSRLS): that role would need write
  grants on tenant tables it should never hold.
- A single-use SECURITY DEFINER function: more moving parts, and an entry in
  the definer list, for what one statement pair does.
