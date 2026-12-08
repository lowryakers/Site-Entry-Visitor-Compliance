// INVARIANT: evidence is never rewritten.
//
// Audit entries now, and agreement revisions and signatures from M1, are
// append-only: no UPDATE, DELETE or TRUNCATE, by the API or by the owner role.
// The list below is the decision; the catalog check makes sure the database
// agrees with it in both directions, so a table cannot gain or lose the
// protection without this file changing in review.
import { sql } from 'kysely';
import type pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Database } from '../../src/db/database.ts';
import { withTenant } from '../../src/db/tenant.ts';
import { createOrg, ownerClient, runtimeDatabase, sqlstateOf } from '../support/db.ts';
import { FACTORIES, type TenantTable } from '../support/factories.ts';

const APPEND_ONLY: readonly TenantTable[] = [
  'agreement_revisions',
  'audit_log',
  'billing_events',
  'document_notices',
  'documents',
  'legal_acceptances',
  'signatures',
  'visit_documents',
];

const APPEND_ONLY_VIOLATION = 'SEA01';
const INSUFFICIENT_PRIVILEGE = '42501';

let db: Database;
let owner: pg.Client;
let orgId: string;

beforeAll(async () => {
  db = runtimeDatabase();
  owner = await ownerClient();
  orgId = await createOrg(db);
  for (const table of APPEND_ONLY) {
    await withTenant(db, orgId, (tx) => FACTORIES[table](tx, orgId));
  }
});

afterAll(async () => {
  await db.destroy();
  await owner.end();
});

it('the database protects exactly the tables declared append-only', async () => {
  const { rows } = await owner.query<{ table: string; triggers: string[] }>(`
    SELECT c.relname AS table, array_agg(t.tgname::text ORDER BY t.tgname) AS triggers
    FROM pg_trigger t
    JOIN pg_class c ON c.oid = t.tgrelid
    JOIN pg_namespace n ON n.oid = c.relnamespace AND n.nspname = 'public'
    JOIN pg_proc p ON p.oid = t.tgfoid AND p.proname = 'forbid_mutation'
    WHERE NOT t.tgisinternal AND t.tgenabled <> 'D'
    GROUP BY c.relname ORDER BY 1`);
  expect(rows).toEqual(
    [...APPEND_ONLY].sort().map((table) => ({
      table,
      triggers: ['append_only_rows', 'append_only_truncate'],
    })),
  );
});

describe.each(APPEND_ONLY)('%s', (table) => {
  it('the API cannot update or delete a row', async () => {
    const update = await sqlstateOf(() =>
      withTenant(db, orgId, (tx) =>
        sql`UPDATE ${sql.table(table)} SET org_id = org_id`.execute(tx),
      ),
    );
    const del = await sqlstateOf(() =>
      withTenant(db, orgId, (tx) => sql`DELETE FROM ${sql.table(table)}`.execute(tx)),
    );
    expect({ update, del }).toEqual({ update: APPEND_ONLY_VIOLATION, del: APPEND_ONLY_VIOLATION });
  });

  it('the API cannot truncate it', async () => {
    const code = await sqlstateOf(() => sql`TRUNCATE ${sql.table(table)}`.execute(db));
    expect(code).toBe(INSUFFICIENT_PRIVILEGE);
  });

  it('the owner role cannot update, delete or truncate either', async () => {
    const asOwner = async (statement: string) => {
      await owner.query('BEGIN');
      try {
        await owner.query(`SELECT set_config('app.org_id', $1, true)`, [orgId]);
        return await sqlstateOf(() => owner.query(statement));
      } finally {
        await owner.query('ROLLBACK');
      }
    };
    expect(await asOwner(`UPDATE ${table} SET org_id = org_id`)).toBe(APPEND_ONLY_VIOLATION);
    expect(await asOwner(`DELETE FROM ${table}`)).toBe(APPEND_ONLY_VIOLATION);
    // CASCADE: the strongest form, which would also empty every table that references this one.
    expect(await asOwner(`TRUNCATE ${table} CASCADE`)).toBe(APPEND_ONLY_VIOLATION);
  });

  it('still accepts new rows', async () => {
    await expect(withTenant(db, orgId, (tx) => FACTORIES[table](tx, orgId))).resolves.toBeDefined();
  });
});
