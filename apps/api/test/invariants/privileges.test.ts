// INVARIANT: the API's database role can read and write rows, and nothing else.
// If the API is ever compromised or simply buggy, it cannot change the schema,
// switch off row-level security, or empty a table.
import { sql } from 'kysely';
import type pg from 'pg';
import { afterAll, beforeAll, expect, it } from 'vitest';
import type { Database } from '../../src/db/database.ts';
import { ownerClient, runtimeDatabase, sqlstateOf } from '../support/db.ts';
import { TEST_DB } from '../support/env.ts';
import { GROWTH_APPEND_ONLY, GROWTH_COUNTERS, GROWTH_TABLES } from '../support/growth.ts';
import { STORAGE_PRIVILEGES, STORAGE_TABLES } from '../support/storage-tables.ts';

let db: Database;
let owner: pg.Client;

beforeAll(async () => {
  db = runtimeDatabase();
  owner = await ownerClient();
});

afterAll(async () => {
  await db.destroy();
  await owner.end();
});

it('is an ordinary role that cannot bypass row-level security', async () => {
  const { rows } = await owner.query(
    `SELECT rolsuper, rolbypassrls, rolcreatedb, rolcreaterole,
            pg_has_role(rolname, 'app_runtime', 'MEMBER') AS in_runtime_group
     FROM pg_roles WHERE rolname = $1`,
    [TEST_DB.runtimeUser],
  );
  expect(rows[0]).toEqual({
    rolsuper: false,
    rolbypassrls: false,
    rolcreatedb: false,
    rolcreaterole: false,
    in_runtime_group: true,
  });
});

it('owns nothing, so no table exempts it from its own policies', async () => {
  const { rows } = await owner.query(
    `SELECT c.relname FROM pg_class c JOIN pg_roles r ON r.oid = c.relowner
     WHERE r.rolname IN ($1, 'app_runtime')`,
    [TEST_DB.runtimeUser],
  );
  expect(rows).toEqual([]);
});

it('has only row-level privileges on tenant tables', async () => {
  const { rows } = await owner.query<{ table: string; privilege: string }>(
    `SELECT c.relname AS table, p.privilege
     FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace AND n.nspname = 'public'
     CROSS JOIN unnest(ARRAY['TRUNCATE', 'REFERENCES', 'TRIGGER']) AS p(privilege)
     WHERE c.relkind IN ('r', 'p') AND has_table_privilege($1, c.oid, p.privilege)`,
    [TEST_DB.runtimeUser],
  );
  expect(rows).toEqual([]);
});

it('has only row-level privileges on lead data, only add and read on its record, and no delete on its counts', async () => {
  const { rows } = await owner.query<{ table: string; privilege: string }>(
    `SELECT n.nspname || '.' || c.relname AS table, p.privilege
     FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace AND n.nspname = 'growth'
     CROSS JOIN unnest(ARRAY['SELECT', 'INSERT', 'UPDATE', 'DELETE', 'TRUNCATE', 'REFERENCES', 'TRIGGER'])
       AS p(privilege)
     WHERE c.relkind IN ('r', 'p') AND has_table_privilege($1, c.oid, p.privilege)
     ORDER BY 1, 2`,
    [TEST_DB.runtimeUser],
  );
  const expected = GROWTH_TABLES.flatMap((table) =>
    (GROWTH_APPEND_ONLY.includes(table as (typeof GROWTH_APPEND_ONLY)[number])
      ? ['INSERT', 'SELECT']
      : GROWTH_COUNTERS.includes(table as (typeof GROWTH_COUNTERS)[number])
        ? ['INSERT', 'SELECT', 'UPDATE']
        : ['DELETE', 'INSERT', 'SELECT', 'UPDATE']
    ).map((privilege) => ({ table, privilege })),
  );
  expect(rows).toEqual(expected);
});

it('has only the reviewed privileges on the bucket bookkeeping (decision 0058)', async () => {
  const { rows } = await owner.query<{ table: string; privilege: string }>(
    `SELECT n.nspname || '.' || c.relname AS table, p.privilege
     FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace AND n.nspname = 'storage'
     CROSS JOIN unnest(ARRAY['SELECT', 'INSERT', 'UPDATE', 'DELETE', 'TRUNCATE', 'REFERENCES', 'TRIGGER'])
       AS p(privilege)
     WHERE c.relkind IN ('r', 'p') AND has_table_privilege($1, c.oid, p.privilege)
     ORDER BY 1, 2`,
    [TEST_DB.runtimeUser],
  );
  expect(rows).toEqual(
    STORAGE_TABLES.flatMap((table) =>
      STORAGE_PRIVILEGES[table].map((privilege) => ({ table, privilege })),
    ),
  );
  // The purge functions' role may only add to the deletion list.
  const resolver = await owner.query<{ table: string; privilege: string }>(
    `SELECT n.nspname || '.' || c.relname AS table, p.privilege
     FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace AND n.nspname = 'storage'
     CROSS JOIN unnest(ARRAY['SELECT', 'INSERT', 'UPDATE', 'DELETE', 'TRUNCATE']) AS p(privilege)
     WHERE c.relkind IN ('r', 'p') AND has_table_privilege('app_resolver', c.oid, p.privilege)
     ORDER BY 1, 2`,
  );
  expect(resolver.rows).toEqual([{ table: 'storage.deletions', privilege: 'INSERT' }]);
});

it('cannot create objects', async () => {
  expect(await sqlstateOf(() => sql`CREATE TABLE public.intruder (id int)`.execute(db))).toBe(
    '42501',
  );
  expect(await sqlstateOf(() => sql`CREATE SCHEMA intruder`.execute(db))).toBe('42501');
  expect(await sqlstateOf(() => sql`CREATE TABLE growth.intruder (id int)`.execute(db))).toBe(
    '42501',
  );
});

it('cannot read migration bookkeeping or call the DDL helpers', async () => {
  expect(await sqlstateOf(() => sql`SELECT * FROM meta.schema_migrations`.execute(db))).toBe(
    '42501',
  );
  expect(
    await sqlstateOf(() => sql`SELECT app.enable_tenant_rls('public.locations')`.execute(db)),
  ).toBe('42501');
});

it('cannot switch row-level security off', async () => {
  expect(
    await sqlstateOf(() => sql`ALTER TABLE locations DISABLE ROW LEVEL SECURITY`.execute(db)),
  ).toBe('42501');
});
