# 0002 Tenancy by row-level security

**Decided:** All customers share one database and schema. Every table carries
`org_id`; Postgres row-level security, forced, filters every query by the org set
for the current transaction. The API's database role owns nothing and cannot
bypass RLS. Foreign keys between tenant tables include `org_id`.

**Why:** A missing `WHERE org_id = ?` is the most likely serious bug in a
multi-customer product, and the most damaging one: one plant seeing another's
visitors and signed agreements. Enforcing it in the database means a query bug
returns nothing rather than someone else's data.

**Rejected:** A database or schema per customer. That is more isolation than
needed, and migrations, pooling and reporting become costly at hundreds of small
customers. Application-only filtering relies on every query being written
correctly, forever.
