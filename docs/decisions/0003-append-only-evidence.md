# 0003 Evidence is append-only

**Decided:** Agreement revisions, signatures and the audit log cannot be updated,
deleted or truncated by any role in ordinary operation, enforced by database
triggers. A changed agreement is a new revision. Each signature records the
revision id, a hash of the exact wording, and the language signed.

**Why:** The product's value in an audit or a dispute is that a record says
exactly what was agreed to, and that nobody could have changed it since. This is
ReadyDoc's rule ("a signature is against words, not against a pointer"), moved
from code convention into the database.
