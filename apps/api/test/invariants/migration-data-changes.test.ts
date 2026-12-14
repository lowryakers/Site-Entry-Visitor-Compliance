// INVARIANT: a migration's data change actually reaches the rows.
//
// Migrations run as the owner role with no tenant set, and row-level security
// is FORCED on every tenant table (0001), so a plain UPDATE, DELETE or
// INSERT ... SELECT in a migration sees no rows and silently changes nothing.
// 0011's screening rewrite did exactly that (docs/screening-scrub.md). Every
// top-level data statement must therefore run while each tenant table it names
// has RLS lifted for the migration's own transaction:
//
//   ALTER TABLE t NO FORCE ROW LEVEL SECURITY;
//   UPDATE t ...;
//   ALTER TABLE t FORCE ROW LEVEL SECURITY;
//
// and every table lifted is forced again before the file ends. Function bodies
// are not checked: they run later, as whoever calls them.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { MIGRATIONS_DIR, readMigrations } from '../../src/db/migrate.ts';
import { ownerClient } from '../support/db.ts';

// Merged, immutable, and known to have changed nothing. Each is corrected by a
// later migration; adding one here needs that correction in the same change.
const KNOWN_NO_OPS: Record<string, string> = {
  '0011_retention.sql': 'screening answers; corrected by 0030_screening_scrub.sql',
};

const DATA = /^(?:WITH\b[\s\S]*?\b)?(UPDATE|DELETE|INSERT|MERGE)\b/i;
const LIFT =
  /^ALTER\s+TABLE\s+(?:ONLY\s+)?(?:public\.)?"?(\w+)"?\s+(NO\s+)?FORCE\s+ROW\s+LEVEL\s+SECURITY$/i;

/** The file's top-level statements: comments, quoted strings and dollar-quoted bodies blanked. */
function statements(sql: string): string[] {
  return sql
    .replace(/\$(\w*)\$[\s\S]*?\$\1\$/g, "''")
    .replace(/--[^\n]*/g, '')
    .replace(/'(?:[^']|'')*'/g, "''")
    .split(';')
    .map((s) => s.replace(/\s+/g, ' ').trim())
    .filter(Boolean);
}

/** Data statements that run with RLS forced on a tenant table they name, and tables left lifted. */
function unliftedChanges(sql: string, tenantTables: readonly string[]): string[] {
  const lifted = new Set<string>();
  const problems: string[] = [];
  for (const stmt of statements(sql)) {
    const lift = LIFT.exec(stmt);
    if (lift?.[1]) {
      if (lift[2]) lifted.add(lift[1].toLowerCase());
      else lifted.delete(lift[1].toLowerCase());
      continue;
    }
    if (!DATA.test(stmt)) continue;
    const named = tenantTables.filter((t) => new RegExp(`\\b${t}\\b`, 'i').test(stmt));
    const forced = named.filter((t) => !lifted.has(t));
    if (forced.length)
      problems.push(`${stmt.slice(0, 60)}… reads or writes ${forced.join(', ')} under forced RLS`);
  }
  for (const t of lifted) problems.push(`${t} is left without FORCE ROW LEVEL SECURITY`);
  return problems;
}

let owner: pg.Client;
let tenantTables: string[];
beforeAll(async () => {
  owner = await ownerClient();
  const { rows } = await owner.query<{ name: string }>(
    `SELECT tablename AS name FROM pg_tables WHERE schemaname = 'public'`,
  );
  tenantTables = rows.map((r) => r.name);
});
afterAll(async () => {
  await owner.end();
});

describe('migrations', () => {
  it('change data only with RLS lifted on every tenant table involved', async () => {
    const found: Record<string, string[]> = {};
    for (const { name } of await readMigrations()) {
      const problems = unliftedChanges(
        readFileSync(join(MIGRATIONS_DIR, name), 'utf8'),
        tenantTables,
      );
      if (problems.length) found[name] = problems;
    }
    expect(Object.keys(found).sort()).toEqual(Object.keys(KNOWN_NO_OPS).sort());
  });
});

describe('the check itself', () => {
  const tables = ['visits', 'visitor_types'];
  it('flags a plain UPDATE, an INSERT ... SELECT and a CTE DELETE', () => {
    expect(unliftedChanges('UPDATE visits SET answers = $$[]$$;', tables)).toHaveLength(1);
    expect(unliftedChanges('INSERT INTO visits SELECT * FROM visits;', tables)).toHaveLength(1);
    expect(unliftedChanges('WITH x AS (SELECT 1) DELETE FROM visits;', tables)).toHaveLength(1);
  });
  it('flags a table it reads that is still forced, and a table left lifted', () => {
    const readsForced = `ALTER TABLE visits NO FORCE ROW LEVEL SECURITY;
      UPDATE visits v SET answers = (SELECT questions FROM visitor_types t WHERE t.id = v.visitor_type_id);
      ALTER TABLE visits FORCE ROW LEVEL SECURITY;`;
    expect(unliftedChanges(readsForced, tables)).toEqual([
      expect.stringContaining('visitor_types under forced RLS'),
    ]);
    expect(unliftedChanges('ALTER TABLE visits NO FORCE ROW LEVEL SECURITY;', tables)).toEqual([
      'visits is left without FORCE ROW LEVEL SECURITY',
    ]);
  });
  it('passes a lifted change, and ignores function bodies and comments', () => {
    const ok = `ALTER TABLE visits NO FORCE ROW LEVEL SECURITY;
      -- UPDATE visitor_types SET x = 1;
      UPDATE visits SET answers = '[]; DELETE FROM visitor_types';
      ALTER TABLE visits FORCE ROW LEVEL SECURITY;
      CREATE FUNCTION f() RETURNS void LANGUAGE sql AS $$ DELETE FROM visits $$;`;
    expect(unliftedChanges(ok, tables)).toEqual([]);
  });
});
