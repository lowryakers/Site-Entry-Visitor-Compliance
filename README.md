# Entrisa

Site entry compliance for small plants, warehouses and job sites. Visitors,
contractors and drivers sign in on their own phones from a QR poster, sign the
site's agreements, and upload the documents the site needs. The site gets a live
"who is on site" list for evacuations and an audit-ready record.

One published price per location, everything included. Set up by the customer in
about ten minutes.

## Status

Live in test mode. Done: visitor sign-in, agreements and signatures, staff
screens, billing, audit exports, certificates of insurance, host alerts and
evacuation roll call. What it is and what is next: `docs/brief.md`.

## Getting started

Requires Node 22.18+ and Postgres 16.

```bash
cp .env.example .env
pnpm install
pnpm db:provision
pnpm db:migrate
pnpm check
```

## Environment variables

Checked at startup: a missing or invalid setting stops the server with its name
(`apps/api/src/config.ts`). Secrets go only into the host's settings.

| Variable                                                           | Needed           | What it is                                                                                           |
| ------------------------------------------------------------------ | ---------------- | ---------------------------------------------------------------------------------------------------- |
| `DATABASE_URL`                                                     | always           | The API's own database role (row-level security applies).                                            |
| `MIGRATION_DATABASE_URL`                                           | migrations       | The owner role, used only to run migrations.                                                         |
| `PUBLIC_URL`                                                       | production       | The app's address, e.g. `https://app.entrisa.com`. Links in emails point here.                       |
| `TRUST_PROXY`                                                      | production       | `true` behind the host's proxy.                                                                      |
| `EMAIL_TRANSPORT`                                                  | —                | `log` (default), `postmark` or `resend`.                                                             |
| `EMAIL_FROM`                                                       | postmark, resend | The sender, e.g. `Entrisa <hello@entrisa.com>`.                                                      |
| `POSTMARK_SERVER_TOKEN`                                            | postmark         | Postmark server token. Secret.                                                                       |
| `RESEND_API_KEY`                                                   | resend           | Resend API key. Secret.                                                                              |
| `BILLING_PROVIDER`                                                 | —                | `none` (default) or `stripe`.                                                                        |
| `STRIPE_SECRET_KEY`, `STRIPE_WEBHOOK_SECRET`                       | stripe           | Secrets.                                                                                             |
| `STRIPE_PRICE_MONTHLY`, `STRIPE_PRICE_YEARLY`                      | stripe           | Price ids.                                                                                           |
| `STRIPE_COUPON_RETENTION_50`, `STRIPE_COUPON_RETENTION_FREE_MONTH` | stripe, optional | Coupons the cancel page may offer (decision 0038). A missing one means that offer is not made.       |
| `ALLOW_DRAFT_PACKS`                                                | —                | Dev/staging only; production offerings = reviewed packs + packs with signUp 'offer' (decision 0033). |

Deployment: `docs/deploy.md`. See `CLAUDE.md` for the rules the codebase enforces, `docs/architecture.md` for
how it fits together, and `docs/evals.md` for how quality is measured.
