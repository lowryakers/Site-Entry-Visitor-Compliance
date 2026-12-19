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
import { GROWTH_APPEND_ONLY } from '../support/growth.ts';

const APPEND_ONLY: readonly TenantTable[] = [
  'agreement_revisions',
  'audit_log',
  'billing_events',
  'document_notices',
  'documents',
  'booking_files',
  'guarantee_refund_events',
  // What a visitor signed on their invite page, before arriving (decision 0088).
  'invite_signatures',
  // Safety video watches (decision 0089): on the invite page, and the visit's own.
  'invite_video_watches',
  'visit_video_watches',
  'legal_acceptances',
  'pack_baselines',
  // Referral credits in Stripe, their failures and reversals (decision 0098).
  'referral_credits',
  // Paper sheets added after a paper day (decision 0087): sealed the night
  // they are added, so never changed or removed before the period ends.
  'paper_sheets',
  // What was read from a sheet and the rows the site confirmed (decision 0110):
  // a correction is a new confirmation, never an edit.
  'paper_sheet_readings',
  'paper_sheet_confirmations',
  'paper_sheet_rows',
  // The nightly records seal (decision 0082).
  'record_seals',
  'signature_reuses',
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
    SELECT CASE n.nspname WHEN 'public' THEN c.relname ELSE n.nspname || '.' || c.relname END AS table, array_agg(t.tgname::text ORDER BY t.tgname) AS triggers
    FROM pg_trigger t
    JOIN pg_class c ON c.oid = t.tgrelid
    JOIN pg_namespace n ON n.oid = c.relnamespace AND n.nspname IN ('public', 'growth')
    JOIN pg_proc p ON p.oid = t.tgfoid AND p.proname = 'forbid_mutation'
    WHERE NOT t.tgisinternal AND t.tgenabled <> 'D'
    GROUP BY 1 ORDER BY 1`);
  expect(rows).toEqual(
    [...APPEND_ONLY, ...GROWTH_APPEND_ONLY].sort().map((table) => ({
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
    // A sealed table also takes UPDATE and DELETE away from the API's role
    // (0082, December 15), which refuses first; the others reach the trigger.
    const { rows } = await sql<{ update: boolean; del: boolean }>`
      SELECT has_table_privilege(${table}, 'UPDATE') AS update,
             has_table_privilege(${table}, 'DELETE') AS del`.execute(db);
    const refusal = (held: boolean | undefined) =>
      held ? APPEND_ONLY_VIOLATION : INSUFFICIENT_PRIVILEGE;
    expect({ update, del }).toEqual({
      update: refusal(rows[0]?.update),
      del: refusal(rows[0]?.del),
    });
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

describe.each(GROWTH_APPEND_ONLY)('%s (lead record, decision 0023)', (table) => {
  it('the API cannot update, delete or truncate it', async () => {
    await sql`INSERT INTO growth.lead_events (lead_id, type) VALUES (gen_random_uuid(), 'lead_created')`.execute(
      db,
    );
    for (const statement of [
      sql`UPDATE ${sql.table(table)} SET dry_run = dry_run`,
      sql`DELETE FROM ${sql.table(table)}`,
      sql`TRUNCATE ${sql.table(table)}`,
    ])
      expect(await sqlstateOf(() => statement.execute(db))).toBe(INSUFFICIENT_PRIVILEGE);
  });

  it('the owner role cannot update, delete or truncate it either', async () => {
    for (const statement of [
      `UPDATE ${table} SET dry_run = dry_run`,
      `DELETE FROM ${table}`,
      `TRUNCATE ${table}`,
    ]) {
      await owner.query('BEGIN');
      try {
        expect(await sqlstateOf(() => owner.query(statement)), statement).toBe(
          APPEND_ONLY_VIOLATION,
        );
      } finally {
        await owner.query('ROLLBACK');
      }
    }
  });
});
