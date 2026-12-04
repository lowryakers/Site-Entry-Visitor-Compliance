# Architecture

## Shape

```
apps/web  ──HTTP + @app/shared contracts──▶  apps/api  ──Kysely──▶  Postgres
(React, phone first)                         (Fastify)               (RLS per customer)
                                                 │
                                                 ├─ pg-boss jobs (M3): alerts, email, COI chasing
                                                 └─ object storage (M3): documents, signatures
```

- **One deployable API, one web bundle, one Postgres.** No microservices. A lean
  team runs this, so every moving part has to earn its place.
- **TypeScript end to end, run without a build step on the server.** Node 22
  strips types natively; `tsc` only checks them.
- **Contracts in `@app/shared`.** Every request and response is a zod schema used
  by both sides. The API validates inputs and serializes outputs against it.

## Tenancy

Shared database, shared schema, `org_id` on every row, isolation enforced by
Postgres row-level security rather than by remembering a `WHERE` clause.

- The API connects as a runtime role that owns nothing and cannot bypass RLS.
  Migrations run as a separate owner role. See `apps/api/src/db/provision.ts`.
- `withTenant(db, orgId, work)` opens a transaction and sets `app.org_id` for that
  transaction only. Every policy filters on it. Outside `withTenant`, a query sees
  no customer rows: it fails closed.
- Foreign keys between tenant tables include `org_id`, because a foreign key check
  ignores RLS. Without that, a row could reference another customer's row by id.
- Public endpoints that must find the tenant before one is known (a visitor
  scanning a QR code) will resolve it through one narrow `SECURITY DEFINER`
  function per lookup, added in M1, never by switching RLS off.

## Evidence

Agreement revisions, signatures and the audit log are append-only, enforced by
triggers that refuse UPDATE, DELETE and TRUNCATE for every role, including the
owner. Re-issuing an agreement creates a new revision; every signature records
the revision, its content hash and the language signed. Industry packs are copied
into a customer's account at sign-up, so updating a pack never changes a
customer's live wording.

Carried over from ReadyDoc: an automatic sign-out is recorded as such and never
presented as a person leaving at that time.

## Domain model (M1 onward)

Organization → locations (the billing unit) → entry points (QR posters, kiosks)
→ visitor types (each a flow defined as data) → visits, signatures, documents.

## Milestones

- **M0** foundations (this).
- **M1** core visit loop: visitor types, agreements, signatures, sign-out, log.
  Ported from ReadyDoc.
- **M2** sign-up, industry packs, QR poster, billing. Completes the ten-minute
  setup eval.
- **M3** host alerts, contractor documents and COI reading, exports, evacuation.
- **M4** imports from Lobbytrack, Envoy and Sign In App. Then the trial.
