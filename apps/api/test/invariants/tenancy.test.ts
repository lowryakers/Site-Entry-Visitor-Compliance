// INVARIANT: one customer can never see or change another customer's data.
//
// Checked two ways, both driven by what is actually in the database rather than
// by a list someone keeps up to date:
//   1. the catalog: every table has forced RLS with a tenant policy, and every
//      foreign key between tenant tables carries the tenant key;
//   2. behaviour: for every table, rows written by one org are invisible to,
//      and untouchable by, another org and by a connection with no org set.
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { sql } from 'kysely';
import type pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Database } from '../../src/db/database.ts';
import { withTenant } from '../../src/db/tenant.ts';
import { createOrg, ownerClient, runtimeDatabase, sqlstateOf } from '../support/db.ts';
import { FACTORIES, TENANT_KEY, type TenantTable } from '../support/factories.ts';
import { GROWTH_TABLES } from '../support/growth.ts';
import { STORAGE_TABLES } from '../support/storage-tables.ts';

let db: Database;
let owner: pg.Client;
let catalogTables: string[];

beforeAll(async () => {
  db = runtimeDatabase();
  owner = await ownerClient();
  const { rows } = await owner.query<{ name: string }>(`
    SELECT c.relname AS name FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = 'public' AND c.relkind IN ('r', 'p') ORDER BY 1`);
  catalogTables = rows.map((r) => r.name);
});

afterAll(async () => {
  await db.destroy();
  await owner.end();
});

const RLS_VIOLATION = '42501';

describe('catalog', () => {
  it('has a factory and tenant key for exactly the tables in the database', () => {
    expect(Object.keys(FACTORIES).sort()).toEqual(catalogTables);
    expect(Object.keys(TENANT_KEY).sort()).toEqual(catalogTables);
  });

  it('forces row-level security on every table, with a tenant policy on its tenant key', async () => {
    const { rows } = await owner.query<{
      table: string;
      enabled: boolean;
      forced: boolean;
      using: string | null;
      check: string | null;
      key_type: string | null;
      key_not_null: boolean | null;
    }>(`
      SELECT c.relname AS table, c.relrowsecurity AS enabled, c.relforcerowsecurity AS forced,
             p.qual AS using, p.with_check AS check,
             format_type(a.atttypid, a.atttypmod) AS key_type, a.attnotnull AS key_not_null
      FROM pg_class c
      JOIN pg_namespace n ON n.oid = c.relnamespace AND n.nspname = 'public'
      LEFT JOIN pg_policies p ON p.schemaname = 'public' AND p.tablename = c.relname
                             AND p.policyname = 'tenant_isolation'
      LEFT JOIN pg_attribute a ON a.attrelid = c.oid
                             AND a.attname = (CASE WHEN c.relname = 'organizations' THEN 'id' ELSE 'org_id' END)
      WHERE c.relkind IN ('r', 'p')`);

    for (const row of rows) {
      const key = TENANT_KEY[row.table as TenantTable];
      const expectation = `(${key} = app.current_org_id())`;
      expect({ table: row.table, enabled: row.enabled, forced: row.forced }).toEqual({
        table: row.table,
        enabled: true,
        forced: true,
      });
      expect(row.using, `${row.table} USING`).toBe(expectation);
      expect(row.check, `${row.table} WITH CHECK`).toBe(expectation);
      expect(row.key_type, `${row.table}.${key} type`).toBe('uuid');
      expect(row.key_not_null, `${row.table}.${key} NOT NULL`).toBe(true);
    }
  });

  it('has no other policies that could widen access', async () => {
    // A RESTRICTIVE policy is ANDed with tenant_isolation, so it can only
    // narrow what an org sees. The one kind allowed is location_scope
    // (decision 0106), on these tables; anything else, or a permissive one, fails.
    const { rows } = await owner.query<{ tablename: string; policyname: string; kind: string }>(
      `SELECT tablename, policyname, permissive AS kind FROM pg_policies
       WHERE schemaname = 'public' AND policyname <> 'tenant_isolation' ORDER BY tablename`,
    );
    const LOCATION_SCOPED = [
      // AI reading's usage record (decision 0108): one location's counts.
      'ai_usage',
      'bookings',
      'certificate_email_opt_outs',
      'certificate_links',
      'entry_points',
      'invites',
      // Reading a paper sheet's names (decision 0110): the sheet's own location.
      'paper_sheet_confirmations',
      'paper_sheet_readings',
      'paper_sheet_rows',
      'paper_sheets',
      'pending_uploads',
      'previous_records',
      'roll_call_people',
      'visits',
    ];
    expect(rows).toEqual(
      LOCATION_SCOPED.map((tablename) => ({
        tablename,
        policyname: 'location_scope',
        kind: 'RESTRICTIVE',
      })),
    );
  });

  it('keeps every foreign key between tenant tables inside one tenant', async () => {
    // A foreign key check ignores RLS, so a reference by id alone could point at
    // another customer's row. Each FK must also match the tenant key.
    const { rows } = await owner.query<{
      name: string;
      child: string;
      parent: string;
      child_cols: string[];
      parent_cols: string[];
    }>(`
      SELECT con.conname AS name, ch.relname AS child, pa.relname AS parent,
        ARRAY(SELECT attname::text FROM unnest(con.conkey) WITH ORDINALITY k(n, i)
              JOIN pg_attribute ON attrelid = con.conrelid AND attnum = k.n ORDER BY i) AS child_cols,
        ARRAY(SELECT attname::text FROM unnest(con.confkey) WITH ORDINALITY k(n, i)
              JOIN pg_attribute ON attrelid = con.confrelid AND attnum = k.n ORDER BY i) AS parent_cols
      FROM pg_constraint con
      JOIN pg_class ch ON ch.oid = con.conrelid
      JOIN pg_class pa ON pa.oid = con.confrelid
      JOIN pg_namespace n ON n.oid = ch.relnamespace AND n.nspname = 'public'
      WHERE con.contype = 'f'`);

    for (const fk of rows) {
      const childKey = TENANT_KEY[fk.child as TenantTable];
      const parentKey = TENANT_KEY[fk.parent as TenantTable];
      const i = fk.child_cols.indexOf(childKey);
      expect(
        i,
        `${fk.name}: ${fk.child} -> ${fk.parent} must include ${childKey}`,
      ).toBeGreaterThanOrEqual(0);
      expect(
        fk.parent_cols[i],
        `${fk.name}: ${childKey} must reference ${fk.parent}.${parentKey}`,
      ).toBe(parentKey);
    }
  });
});

describe('behaviour', () => {
  let orgA: string;
  let orgB: string;

  beforeAll(async () => {
    orgA = await createOrg(db, 'Org A');
    orgB = await createOrg(db, 'Org B');
    for (const table of Object.keys(FACTORIES) as TenantTable[]) {
      // Org A's own row already exists; every other table gets one row for A.
      if (table === 'organizations') continue;
      await withTenant(db, orgA, (tx) => FACTORIES[table](tx, orgA));
    }
  });

  const tables = Object.keys(FACTORIES) as TenantTable[];
  const countAs = (orgId: string, table: TenantTable) =>
    withTenant(db, orgId, async (tx) => {
      const r = await sql<{
        n: number;
      }>`SELECT count(*)::int AS n FROM ${sql.table(table)}`.execute(tx);
      return r.rows[0]?.n ?? 0;
    });

  it.each(tables)('%s: the owning org sees its rows', async (table) => {
    expect(await countAs(orgA, table)).toBeGreaterThan(0);
  });

  it.each(tables)('%s: another org sees none of them', async (table) => {
    const visible = await withTenant(db, orgB, async (tx) => {
      const key = TENANT_KEY[table];
      const r = await sql<{ n: number }>`SELECT count(*)::int AS n FROM ${sql.table(table)}
        WHERE ${sql.ref(key)} = ${orgA}`.execute(tx);
      return r.rows[0]?.n ?? 0;
    });
    expect(visible).toBe(0);
  });

  it.each(tables)('%s: another org can neither update nor delete them', async (table) => {
    const key = TENANT_KEY[table];
    // A table the API's role may not update or delete at all (a sealed one,
    // 0082) refuses outright; any other must match none of orgA's rows.
    const { rows: held } = await sql<{ update: boolean; del: boolean }>`
      SELECT has_table_privilege(${table}, 'UPDATE') AS update,
             has_table_privilege(${table}, 'DELETE') AS del`.execute(db);
    // Each in its own transaction: a refused statement rolls its own back.
    const attempt = async (
      statement: (tx: Parameters<Parameters<typeof withTenant>[2]>[0]) => Promise<{
        numAffectedRows?: bigint;
      }>,
    ) => {
      try {
        return await withTenant(db, orgB, async (tx) =>
          Number((await statement(tx)).numAffectedRows ?? 0n),
        );
      } catch (err) {
        return (err as { code?: string }).code ?? 'unknown';
      }
    };
    const tried = {
      update: await attempt((tx) =>
        sql`UPDATE ${sql.table(table)} SET ${sql.ref(key)} = ${sql.ref(key)}
          WHERE ${sql.ref(key)} = ${orgA}`.execute(tx),
      ),
      del: await attempt((tx) =>
        sql`DELETE FROM ${sql.table(table)} WHERE ${sql.ref(key)} = ${orgA}`.execute(tx),
      ),
    };
    expect(tried).toEqual({
      update: held[0]?.update ? 0 : '42501',
      del: held[0]?.del ? 0 : '42501',
    });
    expect(await countAs(orgA, table)).toBeGreaterThan(0);
  });

  it.each(tables)('%s: another org cannot write a row into it', async (table) => {
    const code = await sqlstateOf(() => withTenant(db, orgB, (tx) => FACTORIES[table](tx, orgA)));
    expect(code).toBe(RLS_VIOLATION);
  });

  it.each(tables)('%s: a connection with no org set sees nothing', async (table) => {
    const r = await sql<{ n: number }>`SELECT count(*)::int AS n FROM ${sql.table(table)}`.execute(
      db,
    );
    expect(r.rows[0]?.n).toBe(0);
  });

  it('does not carry one request’s org into the next use of a pooled connection', async () => {
    await withTenant(db, orgA, () => Promise.resolve());
    const r = await sql<{ org: string | null }>`SELECT app.current_org_id() AS org`.execute(db);
    expect(r.rows[0]?.org).toBeNull();
  });

  it('rejects an org id that is not a uuid before touching the database', async () => {
    await expect(withTenant(db, "x' OR 1=1 --", () => Promise.resolve())).rejects.toThrow();
  });
});

describe('outside public', () => {
  it('has tables only in public (tenant), growth and storage (reviewed) and meta (migrations)', async () => {
    const { rows } = await owner.query<{ name: string }>(`
      SELECT n.nspname || '.' || c.relname AS name
      FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
      WHERE c.relkind IN ('r', 'p')
        AND n.nspname NOT IN ('public', 'pg_catalog', 'information_schema')
        AND n.nspname NOT LIKE 'pg_toast%'
      ORDER BY 1`);
    expect(rows.map((r) => r.name)).toEqual(
      ['meta.schema_migrations', ...GROWTH_TABLES, ...STORAGE_TABLES].sort(),
    );
  });

  it('has no foreign key between a customer’s tables and lead data, either way', async () => {
    const { rows } = await owner.query<{ name: string }>(`
      SELECT con.conname AS name
      FROM pg_constraint con
      JOIN pg_class ch ON ch.oid = con.conrelid JOIN pg_namespace cn ON cn.oid = ch.relnamespace
      JOIN pg_class pa ON pa.oid = con.confrelid JOIN pg_namespace pn ON pn.oid = pa.relnamespace
      WHERE con.contype = 'f' AND cn.nspname <> pn.nspname`);
    expect(rows).toEqual([]);
  });

  it('is reached only by the leads code: no request handler elsewhere can read it', () => {
    const api = fileURLToPath(new URL('../../', import.meta.url));
    const allowed = [
      /^src\/leads\//,
      /^src\/db\/schema\.gen\.ts$/,
      /^scripts\/leads-[a-z-]+\.ts$/,
      /^scripts\/db-types\.ts$/,
    ];
    const files = (dir: string): string[] =>
      readdirSync(join(api, dir), { withFileTypes: true }).flatMap((e) =>
        e.isDirectory()
          ? files(join(dir, e.name))
          : e.name.endsWith('.ts')
            ? [join(dir, e.name)]
            : [],
      );
    const offenders = [...files('src'), ...files('scripts')].filter(
      (f) =>
        !allowed.some((a) => a.test(f)) && /\bgrowth[._]/.test(readFileSync(join(api, f), 'utf8')),
    );
    expect(offenders).toEqual([]);
  });

  it('the bucket bookkeeping is reached only by the storage code and its scripts', () => {
    const api = fileURLToPath(new URL('../../', import.meta.url));
    const allowed = [
      /^src\/storage\//,
      /^src\/db\/schema\.gen\.ts$/,
      /^scripts\/storage-[a-z-]+\.ts$/,
      /^scripts\/db-types\.ts$/,
    ];
    const files = (dir: string): string[] =>
      readdirSync(join(api, dir), { withFileTypes: true }).flatMap((e) =>
        e.isDirectory()
          ? files(join(dir, e.name))
          : e.name.endsWith('.ts')
            ? [join(dir, e.name)]
            : [],
      );
    const offenders = [...files('src'), ...files('scripts')].filter(
      (f) =>
        !allowed.some((a) => a.test(f)) &&
        /\bstorage\.(deletions|backfill_state|sweeps)\b/.test(readFileSync(join(api, f), 'utf8')),
    );
    expect(offenders).toEqual([]);
  });
});
