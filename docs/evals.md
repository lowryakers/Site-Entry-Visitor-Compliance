# Evals: how quality is measured

The rule: **a check proves a rule for everything, including code that does not
exist yet.** One-off scripts that each guard a single past bug are not added;
they rot, and they only protect against the mistake already made. Every check
below was broken on purpose before it was trusted.

## On every push (CI blocks the merge)

| Layer                              | What it proves                                                                                                                                                                                  | Where                                                            | Since |
| ---------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------- | ----- |
| Formatting, lint                   | Consistent code; no unawaited promises; module boundaries (web never imports api, shared imports nothing)                                                                                       | `eslint.config.js`                                               | M0    |
| Types                              | Strict TypeScript across all packages                                                                                                                                                           | `pnpm typecheck`                                                 | M0    |
| Fresh database                     | Migrations build a brand-new database from 0001                                                                                                                                                 | CI step, test global setup                                       | M0    |
| Schema types                       | Generated query types match the migrated schema                                                                                                                                                 | `pnpm db:types --verify`                                         | M0    |
| **Tenant isolation**               | Every table has forced RLS on its tenant key; every FK stays inside a tenant; for every table, another org cannot read, update, delete or insert, and a connection with no org sees nothing     | `test/invariants/tenancy.test.ts`                                | M0    |
| **Append-only evidence**           | Declared tables refuse UPDATE/DELETE/TRUNCATE from the API and the owner; the database protects exactly the declared tables                                                                     | `test/invariants/append-only.test.ts`                            | M0    |
| **Database privileges**            | The API role cannot bypass RLS, own, create, truncate or alter anything                                                                                                                         | `test/invariants/privileges.test.ts`                             | M0    |
| **Migrations**                     | Applied migrations cannot be edited, deleted or reordered                                                                                                                                       | `test/invariants/migrations.test.ts`                             | M0    |
| **Route access**                   | Every route declares access and a response schema or the server will not start; the public surface matches a reviewed list                                                                      | `test/invariants/routes.test.ts`                                 | M0    |
| Accessibility                      | WCAG 2.1 AA (axe) on every screen                                                                                                                                                               | `apps/web/e2e`                                                   | M0    |
| Phone layout                       | No sideways scroll; no console errors; Android, tablet, and iPhone (WebKit) in CI                                                                                                               | `apps/web/e2e`                                                   | M0    |
| Bilingual                          | Spanish catalog has every key (compile time); language follows the phone and persists                                                                                                           | `apps/web/src/i18n`, e2e                                         | M0    |
| Phone budget                       | Initial JavaScript under budget                                                                                                                                                                 | `apps/web/scripts/check-bundle-size.ts`                          | M0    |
| **Packs**                          | Every file in `packs/` validates, is fully bilingual, and sets up a working customer                                                                                                            | `test/invariants/packs.test.ts`                                  | M1a   |
| **Every visitor type, every pack** | Each visitor type of each pack signs in, in English and Spanish, through the API (records exactly the words shown) and through the browser on phone, tablet and iPhone (every screen axe-clean) | `test/api/entry.test.ts`, `apps/web/e2e/sign-in.spec.ts`         | M1a   |
| **Cross-tenant functions**         | Only reviewed `SECURITY DEFINER` functions exist, owned by a role that cannot log in, not callable by PUBLIC, with a fixed search_path                                                          | `test/invariants/definer-functions.test.ts`                      | M1a   |
| **Unauthenticated surface**        | Every route reachable without signing in (public and QR) is on a reviewed list and rate-limited                                                                                                 | `test/invariants/routes.test.ts`                                 | M1a   |
| **Same-origin changes**            | Every request that changes something, on every route, is refused unless it comes from our own site                                                                                              | `test/invariants/routes.test.ts`                                 | M1b   |
| **Staff routes need a session**    | Every staff route refuses a request with no session or an unknown one                                                                                                                           | `test/invariants/routes.test.ts`                                 | M1b   |
| Accounts                           | Sign-up, single-use expiring links, sessions and sign-out; link requests never reveal whether an account exists                                                                                 | `test/api/accounts.test.ts`, `test/db/account-functions.test.ts` | M1b   |
| Staff views                        | Each site sees only its own visitors; a visit shows exactly what was asked, chosen and signed; staff sign-out records who did it                                                                | `test/api/staff.test.ts`, `apps/web/e2e/staff.spec.ts`           | M1b   |
| Visit records                      | Sign-in facts never change; a visit closes once, recording how; signatures carry the database-computed hash of the words in the language shown                                                  | `test/db/visit-rules.test.ts`                                    | M1a   |
| **Ten-minute setup**               | Sign-up → industry → logo → QR poster → first visitor signed in, within a fixed budget of screens and inputs                                                                                    | e2e                                                              | M2    |
| Imports                            | Real competitor exports (anonymized) produce expected visitors, visits and signatures                                                                                                           | golden files                                                     | M4    |
| Exports                            | Audit PDF and CSV match expected output                                                                                                                                                         | golden files                                                     | M3    |
| Visual                             | Screenshots of key screens, reviewed on change                                                                                                                                                  | e2e                                                              | M1    |

## When the relevant code or prompt changes, and nightly

| Eval               | Measure                                                                                                                | Since    |
| ------------------ | ---------------------------------------------------------------------------------------------------------------------- | -------- |
| COI reading        | Field-level accuracy (insurer, policy limits, effective and expiry dates) on labeled certificates; pass mark per field | M3       |
| First-line support | Graded answers; required handoff to a person for anything about signed agreements or lost records                      | after M4 |

## In production

- Synthetic visitor signs in every few minutes; alert on failure.
- Activation: time from sign-up to first visitor; setup completed without
  contacting us. This is the trial's success test, measured, not felt.
- Error monitoring on API and web.

## Test data

Real files (competitor exports, COIs) go in `fixtures/private/`, which git
ignores. CI uses anonymized copies only.
