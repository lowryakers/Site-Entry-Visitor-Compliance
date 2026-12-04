# Site Entry (working name)

Site entry compliance for small plants, warehouses and job sites. Visitors,
contractors and drivers sign in on their own phones from a QR poster, sign the
site's agreements, and upload the documents the site needs. The site gets a live
"who is on site" list for evacuations and an audit-ready record.

One published price per location, everything included. Set up by the customer in
about ten minutes.

## Status

M0 (foundations) and M1a (the visitor's sign-in flow) are done: QR entry,
visitor types, agreements with frozen per-language wording, signatures, phone
pass and sign-out. Next: M1b, the site's side (staff login, visit log).

## Getting started

Requires Node 22.18+ and Postgres 16.

```bash
cp .env.example .env
pnpm install
pnpm db:provision
pnpm db:migrate
pnpm check
```

Deployment: `docs/deploy.md`. See `CLAUDE.md` for the rules the codebase enforces, `docs/architecture.md` for
how it fits together, and `docs/evals.md` for how quality is measured.
