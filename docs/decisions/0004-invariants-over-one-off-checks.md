# 0004 Invariant checks over one-off checks

**Decided:** Quality checks are written as rules over the whole codebase or
database (every table, every route, every pack), driven by the catalog or the
type system, so code added later is covered automatically. Each check is broken
deliberately once before it is trusted.

**Why:** ReadyDoc accumulated 278 single-purpose verify scripts, each guarding a
bug already seen once. They cannot protect code that does not exist yet, and they
drift. Rules that enumerate what actually exists can.
