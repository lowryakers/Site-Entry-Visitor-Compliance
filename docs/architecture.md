# Architecture

## Shape

```
apps/web  ──HTTP + @app/shared contracts──▶  apps/api  ──Kysely──▶  Postgres
(React, phone first)                         (Fastify)               (RLS per customer)
                                                 │
                                                 ├─ in-process jobs: email outbox, auto sign-out,
                                                 │  document reminders (src/jobs.ts)
                                                 └─ files in Postgres: logos, visitor documents
                                                    (bytea; object storage when volume needs it)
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
- A visitor scanning a QR code has no session. The token is resolved through one
  narrow `SECURITY DEFINER` function (decision 0005), never by switching RLS off.

## Evidence

Agreement revisions, signatures and the audit log are append-only, enforced by
triggers that refuse UPDATE, DELETE and TRUNCATE for every role, including the
owner. Re-issuing an agreement creates a new revision; every signature records
the revision, its content hash and the language signed. Industry packs are copied
into a customer's account at sign-up, so updating a pack never changes a
customer's live wording.

Carried over from ReadyDoc: an automatic sign-out is recorded as such and never
presented as a person leaving at that time.

## Domain model

Organization → locations (the billing unit) → entry points (QR posters, kiosks)
→ visitor types (questions as validated data, agreements in a set order) →
people (deduplicated by email) → visits → signatures. Agreements hold their
wording in append-only revisions. Industry packs (`packs/*.json`) are copied
into a customer at sign-up by the same code the tests and seed use.

The visitor flow: scan → choose type → details → questions (a screening answer
can stop entry, which is recorded) → each agreement, signed → phone pass with a
live clock → sign out from the pass, or by scanning the QR code again.

## Milestones

- **M0** foundations (done).
- **M1a** the visitor's side: QR entry, visitor types, agreements, signatures,
  pass, self sign-out (done).
- **M1b** the site's side (done): sign-up, sign-in by emailed link, who is on
  site, visit log, a visit in full, staff sign-out, automatic sign-out, QR link.
  Email outbox and background jobs (decision 0009).
- **M2** the ten-minute setup (done, apart from real email): lean or full
  industry packs, conditional questions, editing questions and agreement
  wording (new revisions), logo, printable QR poster, Stripe billing with a
  14-day trial (decision 0011), and the ten-minute setup eval.
- **M3**, in this order (decision 0014: built for the site with few visitors):
  audit exports (done, decision 0015), contractor documents (done, decision
  0016; reading certificates automatically still to come), host alerts
  (done, decision 0017), evacuation roll call (done, decision 0018).
- **M4** imports from Lobbytrack, Envoy and Sign In App. Then the trial.
