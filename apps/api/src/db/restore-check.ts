// A read-only report on a database, used to prove a backup restores
// (docs/restore-test.md). Counts, timestamps and catalog names only: it never
// selects a column that could hold a name, an email or what a visitor wrote.
// Everything runs in one READ ONLY transaction that is rolled back at the end.
import { readdir } from 'node:fs/promises';
import type pg from 'pg';

export type RestoreCheckStatus = 'PASS' | 'FAIL' | 'INFO';
export interface RestoreCheckLine {
  status: RestoreCheckStatus;
  text: string;
}
export interface RestoreCheckResult {
  lines: RestoreCheckLine[];
  ok: boolean;
  /** Row count per table, keyed as printed (a public table by its name, others schema-first). Empty when refused. */
  counts: Record<string, number>;
  /** The newest-activity values, keyed by label ("latest visit"), as printed. */
  latest: Record<string, string>;
}

export const BYPASS_MESSAGE =
  'this login cannot bypass row-level security; use the database’s superuser URL (Railway: the Postgres service’s DATABASE_URL, used from a service inside the project), otherwise counts read 0';

/** The schemas whose tables are counted. */
const COUNTED_SCHEMAS = ['public', 'growth'];
/** Evidence tables that must refuse edits and deletes (decision 0002). */
const MUST_BE_APPEND_ONLY = ['audit_log', 'signatures', 'billing_events', 'legal_acceptances'];
/** The newest moment of activity a restored copy should carry. */
const LATEST = [
  { label: 'latest visit', table: 'visits', column: 'signed_in_at' },
  { label: 'latest signature', table: 'signatures', column: 'signed_at' },
  { label: 'latest audit entry', table: 'audit_log', column: 'occurred_at' },
] as const;

const iso = (value: Date | null): string => (value ? value.toISOString() : 'none');

export async function runRestoreCheck(
  client: pg.Client,
  opts: { migrationsDir: string },
): Promise<RestoreCheckResult> {
  const lines: RestoreCheckLine[] = [];
  const counts: Record<string, number> = {};
  const latestByLabel: Record<string, string> = {};
  const add = (status: RestoreCheckStatus, text: string) => lines.push({ status, text });
  const id = (name: string) => client.escapeIdentifier(name);

  await client.query('BEGIN READ ONLY');
  try {
    // a. Under FORCE row-level security an ordinary login reads every table as
    //    empty. Stop before printing counts that would look like a lost backup.
    const role = await client.query<{ bypass: boolean | null }>(
      'SELECT rolsuper OR rolbypassrls AS bypass FROM pg_roles WHERE rolname = current_user',
    );
    if (role.rows[0]?.bypass !== true) {
      add('FAIL', BYPASS_MESSAGE);
      return { lines, ok: false, counts, latest: latestByLabel };
    }

    // b. Which database this is.
    const where = await client.query<{ db: string; version: string }>(
      "SELECT current_database() AS db, current_setting('server_version') AS version",
    );
    add('INFO', `database: ${where.rows[0]?.db ?? '?'}`);
    add('INFO', `server version: ${where.rows[0]?.version ?? '?'}`);
    const newest = await client.query<{ at: Date | null }>(
      'SELECT max(applied_at) AS at FROM meta.schema_migrations',
    );
    add('INFO', `newest migration applied at: ${iso(newest.rows[0]?.at ?? null)}`);

    // c. Every table, found in the catalog, so a table added later is counted too.
    const tables = await client.query<{ schema: string; table: string }>(
      `SELECT n.nspname AS schema, c.relname AS table
         FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
        WHERE n.nspname = ANY($1) AND c.relkind IN ('r', 'p')
        ORDER BY n.nspname, c.relname`,
      [COUNTED_SCHEMAS],
    );
    for (const { schema, table } of tables.rows) {
      const count = await client.query<{ n: string }>(
        `SELECT count(*)::text AS n FROM ${id(schema)}.${id(table)}`,
      );
      const name = schema === 'public' ? table : `${schema}.${table}`;
      counts[name] = Number(count.rows[0]?.n ?? '0');
      add('INFO', `${name}: ${count.rows[0]?.n ?? '0'} rows`);
    }

    // d. The newest activity, to compare with the backup's own timestamp.
    const present = new Set(tables.rows.filter((t) => t.schema === 'public').map((t) => t.table));
    for (const { label, table, column } of LATEST) {
      if (!present.has(table)) {
        latestByLabel[label] = `none (no ${table} table)`;
        add('INFO', `${label}: none (no ${table} table)`);
        continue;
      }
      const latest = await client.query<{ at: Date | null }>(
        `SELECT max(${id(column)}) AS at FROM public.${id(table)}`,
      );
      latestByLabel[label] = iso(latest.rows[0]?.at ?? null);
      add('INFO', `${label}: ${latestByLabel[label]}`);
    }

    // e. The same migrations as the code it will run with.
    const applied = new Set(
      (await client.query<{ name: string }>('SELECT name FROM meta.schema_migrations')).rows.map(
        (r) => r.name,
      ),
    );
    const files = new Set((await readdir(opts.migrationsDir)).filter((n) => n.endsWith('.sql')));
    const missing = [...files].filter((n) => !applied.has(n)).sort();
    const extra = [...applied].filter((n) => !files.has(n)).sort();
    if (missing.length === 0 && extra.length === 0)
      add('PASS', `migrations match the repo (${String(files.size)})`);
    else
      add(
        'FAIL',
        `migrations differ from the repo: ${[
          missing.length ? `not applied: ${missing.join(', ')}` : '',
          extra.length ? `applied but not in the repo: ${extra.join(', ')}` : '',
        ]
          .filter(Boolean)
          .join('; ')}`,
      );

    // f. Row-level security enabled and forced on every tenant table (the
    //    tenancy invariant's set: every table in public).
    const unguarded = await client.query<{ table: string }>(
      `SELECT c.relname AS table
         FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
        WHERE n.nspname = 'public' AND c.relkind IN ('r', 'p')
          AND NOT (c.relrowsecurity AND c.relforcerowsecurity)
        ORDER BY c.relname`,
    );
    if (unguarded.rows.length === 0)
      add('PASS', 'row-level security is enabled and forced on every public table');
    else
      add(
        'FAIL',
        `row-level security is not enabled and forced on: ${unguarded.rows.map((r) => r.table).join(', ')}`,
      );

    // g. The evidence tables still refuse edits and deletes.
    const guarded = new Set(
      (
        await client.query<{ table: string }>(
          `SELECT c.relname AS table
             FROM pg_trigger t JOIN pg_class c ON c.oid = t.tgrelid
             JOIN pg_namespace n ON n.oid = c.relnamespace
            WHERE t.tgname = 'append_only_rows' AND NOT t.tgisinternal AND n.nspname = 'public'`,
        )
      ).rows.map((r) => r.table),
    );
    const notGuarded = MUST_BE_APPEND_ONLY.filter((t) => !guarded.has(t));
    if (notGuarded.length === 0)
      add('PASS', `append-only trigger on ${MUST_BE_APPEND_ONLY.join(', ')}`);
    else add('FAIL', `append-only trigger missing on: ${notGuarded.join(', ')}`);
    add('INFO', `append-only tables: ${[...guarded].sort().join(', ')}`);

    return {
      lines,
      ok: lines.every((l) => l.status !== 'FAIL'),
      counts,
      latest: latestByLabel,
    };
  } finally {
    await client.query('ROLLBACK');
  }
}
