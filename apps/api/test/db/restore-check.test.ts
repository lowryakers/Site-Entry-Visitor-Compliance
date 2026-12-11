// The restore check (docs/restore-test.md) runs against a database of its own,
// built from the same migrations, so the tests can break it on purpose (a table
// without forced row-level security, a dropped trigger) without touching the
// shared test database the other suites are using.
import { execFile } from 'node:child_process';
import { cp, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createDatabase, type Database } from '../../src/db/database.ts';
import { MIGRATIONS_DIR, migrate } from '../../src/db/migrate.ts';
import {
  BYPASS_MESSAGE,
  runRestoreCheck,
  type RestoreCheckResult,
} from '../../src/db/restore-check.ts';
import { compareRestore } from '../../src/db/restore-job.ts';
import { withTenant } from '../../src/db/tenant.ts';
import { createOrg, sqlstateOf } from '../support/db.ts';
import { TEST_DB } from '../support/env.ts';
import { FACTORIES } from '../support/factories.ts';

const SCRATCH = 'site_entry_restore_check';
const withDatabase = (url: string, name: string) => {
  const u = new URL(url);
  u.pathname = `/${name}`;
  return u.toString();
};
const superUrl = withDatabase(TEST_DB.adminUrl, SCRATCH);
const ownerUrl = withDatabase(TEST_DB.ownerUrl, SCRATCH);
const runtimeUrl = withDatabase(TEST_DB.runtimeUrl, SCRATCH);
const SCRIPT = fileURLToPath(new URL('../../scripts/restore-check.ts', import.meta.url));
const JOB = fileURLToPath(new URL('../../scripts/restore-job.ts', import.meta.url));

async function connect(url: string): Promise<pg.Client> {
  const client = new pg.Client({ connectionString: url });
  await client.connect();
  return client;
}

/** Runs the check as the database superuser, the way docs/restore-test.md does. */
async function check(migrationsDir = MIGRATIONS_DIR): Promise<RestoreCheckResult> {
  const client = await connect(superUrl);
  try {
    return await runRestoreCheck(client, { migrationsDir });
  } finally {
    await client.end();
  }
}

/** Runs SQL as the superuser on the scratch database (setting up broken states). */
async function asSuper(sql: string): Promise<void> {
  const client = await connect(superUrl);
  try {
    await client.query(sql);
  } finally {
    await client.end();
  }
}

const texts = (r: RestoreCheckResult) => r.lines.map((l) => `${l.status} ${l.text}`);
const fails = (r: RestoreCheckResult) =>
  r.lines.filter((l) => l.status === 'FAIL').map((l) => l.text);

let app: Database;

beforeAll(async () => {
  // Created directly rather than through provision(): the login roles already
  // exist (global setup), and re-provisioning them while other suites hold
  // connections is needless churn.
  const admin = await connect(TEST_DB.adminUrl);
  try {
    const id = (s: string) => admin.escapeIdentifier(s);
    await admin.query(`DROP DATABASE IF EXISTS ${id(SCRATCH)} WITH (FORCE)`);
    await admin.query(`CREATE DATABASE ${id(SCRATCH)} OWNER ${id(TEST_DB.ownerUser)}`);
    await admin.query(`REVOKE ALL ON DATABASE ${id(SCRATCH)} FROM PUBLIC`);
    await admin.query(`GRANT CONNECT ON DATABASE ${id(SCRATCH)} TO app_runtime`);
  } finally {
    await admin.end();
  }
  await migrate(ownerUrl);
  app = createDatabase(runtimeUrl, { max: 2 });
}, 60_000);

afterAll(async () => {
  await app.destroy();
  const admin = await connect(TEST_DB.adminUrl);
  try {
    await admin.query(`DROP DATABASE IF EXISTS ${admin.escapeIdentifier(SCRATCH)} WITH (FORCE)`);
  } finally {
    await admin.end();
  }
});

describe('restore check', () => {
  it('passes on a freshly migrated database and counts every table it finds', async () => {
    const result = await check();
    expect(fails(result)).toEqual([]);
    expect(result.ok).toBe(true);
    expect(texts(result)).toContain(`INFO database: ${SCRATCH}`);
    expect(result.lines.filter((l) => l.status === 'PASS')).toHaveLength(3);

    // Every table in public and growth, from the catalog itself.
    const client = await connect(superUrl);
    const { rows } = await client.query<{ name: string }>(
      `SELECT CASE WHEN n.nspname = 'public' THEN c.relname ELSE n.nspname || '.' || c.relname END AS name
         FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
        WHERE n.nspname IN ('public', 'growth') AND c.relkind IN ('r', 'p')`,
    );
    await client.end();
    expect(rows.length).toBeGreaterThan(20);
    expect(rows.some((r) => r.name.startsWith('growth.'))).toBe(true);
    for (const { name } of rows) expect(texts(result)).toContain(`INFO ${name}: 0 rows`);
    expect(texts(result)).toContain('INFO latest visit: none');
  });

  it('counts a table added after it was written, without being told about it', async () => {
    await asSuper(`CREATE TABLE public.restore_probe (org_id uuid NOT NULL);
      ALTER TABLE public.restore_probe ENABLE ROW LEVEL SECURITY;
      ALTER TABLE public.restore_probe FORCE ROW LEVEL SECURITY;
      INSERT INTO public.restore_probe VALUES (gen_random_uuid()), (gen_random_uuid());`);
    try {
      const result = await check();
      expect(texts(result)).toContain('INFO restore_probe: 2 rows');
      expect(result.ok).toBe(true);
    } finally {
      await asSuper('DROP TABLE public.restore_probe');
    }
  });

  it('counts real rows and the latest visit, and prints no name or email', async () => {
    const org = await createOrg(app);
    await withTenant(app, org, async (tx) => {
      await FACTORIES.visits(tx, org);
      await FACTORIES.visits(tx, org);
      await FACTORIES.signatures(tx, org); // makes a third visit
      await FACTORIES.users(tx, org);
    });
    const client = await connect(superUrl);
    const { rows } = await client.query<{ at: Date }>('SELECT max(signed_in_at) AS at FROM visits');
    const { rows: people } = await client.query<{ first_name: string; last_name: string }>(
      'SELECT first_name, last_name FROM people',
    );
    const { rows: users } = await client.query<{ email: string; name: string }>(
      'SELECT email, name FROM users',
    );
    await client.end();

    const result = await check();
    expect(result.ok).toBe(true);
    expect(texts(result)).toContain('INFO visits: 3 rows');
    // The same numbers, as data for the restore job's comparison.
    expect(result.counts).toMatchObject({ visits: 3, signatures: 1, organizations: 1 });
    expect(result.latest['latest visit']).toBe(rows[0]?.at.toISOString());
    expect(texts(result)).toContain('INFO signatures: 1 rows');
    expect(texts(result)).toContain('INFO organizations: 1 rows');
    expect(texts(result)).toContain(`INFO latest visit: ${String(rows[0]?.at.toISOString())}`);
    expect(texts(result).find((t) => t.startsWith('INFO latest signature: '))).not.toBe(
      'INFO latest signature: none',
    );

    const output = texts(result).join('\n');
    const personal = [
      ...people.flatMap((p) => [p.first_name, p.last_name]),
      ...users.flatMap((u) => [u.email, u.name]),
      'Ana Ruiz', // the typed signature
      '@',
    ];
    for (const value of personal) expect(output).not.toContain(value);
  });

  it('refuses to count as a login that row-level security applies to', async () => {
    const client = await connect(runtimeUrl);
    try {
      const result = await runRestoreCheck(client, { migrationsDir: MIGRATIONS_DIR });
      expect(result.ok).toBe(false);
      expect(result.lines).toEqual([{ status: 'FAIL', text: BYPASS_MESSAGE }]);
    } finally {
      await client.end();
    }
  });

  it('reads inside one READ ONLY transaction, rolls it back and changes nothing', async () => {
    const client = await connect(superUrl);
    const sent: string[] = [];
    const query = client.query.bind(client) as (...a: unknown[]) => Promise<unknown>;
    (client as unknown as { query: unknown }).query = (...a: unknown[]) => {
      sent.push(typeof a[0] === 'string' ? a[0] : '');
      return query(...a);
    };
    try {
      const first = await runRestoreCheck(client, { migrationsDir: MIGRATIONS_DIR });
      expect(sent[0]).toBe('BEGIN READ ONLY');
      expect(sent.at(-1)).toBe('ROLLBACK');
      expect(sent.filter((s) => /^\s*(insert|update|delete|alter|create|drop)\b/i.test(s))).toEqual(
        [],
      );
      // Not left inside a transaction.
      const state = (await query('SELECT txid_current_if_assigned() IS NULL AS idle')) as {
        rows: { idle: boolean }[];
      };
      expect(state.rows[0]?.idle).toBe(true);

      const second = await runRestoreCheck(client, { migrationsDir: MIGRATIONS_DIR });
      expect(texts(second)).toEqual(texts(first));
    } finally {
      await client.end();
    }

    // And the transaction it opens really does refuse writes.
    const probe = await connect(superUrl);
    try {
      await probe.query('BEGIN READ ONLY');
      expect(
        await sqlstateOf(() =>
          probe.query("INSERT INTO organizations (id, name) VALUES (gen_random_uuid(), 'x')"),
        ),
      ).toBe('25006');
      await probe.query('ROLLBACK');
    } finally {
      await probe.end();
    }
  });

  it('fails when the migrations differ from the repo, naming each one', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'restore-check-'));
    try {
      await cp(MIGRATIONS_DIR, dir, { recursive: true });
      await writeFile(join(dir, '9999_not_applied.sql'), 'SELECT 1;');
      const result = await check(dir);
      expect(result.ok).toBe(false);
      expect(fails(result)).toEqual([
        'migrations differ from the repo: not applied: 9999_not_applied.sql',
      ]);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }

    const client = await connect(superUrl);
    const { rows } = await client.query<{ name: string }>(
      'SELECT name FROM meta.schema_migrations ORDER BY name DESC LIMIT 1',
    );
    await client.end();
    const newest = String(rows[0]?.name);
    const short = await mkdtemp(join(tmpdir(), 'restore-check-'));
    try {
      await cp(MIGRATIONS_DIR, short, { recursive: true });
      await rm(join(short, newest));
      expect(fails(await check(short))).toEqual([
        `migrations differ from the repo: applied but not in the repo: ${newest}`,
      ]);
    } finally {
      await rm(short, { recursive: true, force: true });
    }
  });

  it('fails when a public table has row-level security without FORCE', async () => {
    await asSuper(`CREATE TABLE public.restore_unforced (org_id uuid NOT NULL);
      ALTER TABLE public.restore_unforced ENABLE ROW LEVEL SECURITY;`);
    try {
      const result = await check();
      expect(result.ok).toBe(false);
      expect(fails(result)).toEqual([
        'row-level security is not enabled and forced on: restore_unforced',
      ]);
    } finally {
      await asSuper('DROP TABLE public.restore_unforced');
    }
  });

  it('fails when an evidence table lost its append-only trigger', async () => {
    const client = await connect(superUrl);
    const { rows } = await client.query<{ def: string }>(
      `SELECT pg_get_triggerdef(t.oid) AS def FROM pg_trigger t
        WHERE t.tgname = 'append_only_rows' AND t.tgrelid = 'public.billing_events'::regclass`,
    );
    await client.end();
    expect(rows).toHaveLength(1);
    await asSuper('DROP TRIGGER append_only_rows ON public.billing_events');
    try {
      const result = await check();
      expect(result.ok).toBe(false);
      expect(fails(result)).toEqual(['append-only trigger missing on: billing_events']);
    } finally {
      await asSuper(String(rows[0]?.def));
    }
    expect((await check()).ok).toBe(true);
  });
});

describe('restore check command', () => {
  const run = async (env: Record<string, string | undefined>, args: string[] = []) => {
    try {
      const { stdout, stderr } = await promisify(execFile)(process.execPath, [SCRIPT, ...args], {
        env: { PATH: process.env.PATH, ...env },
      });
      return { code: 0, out: stdout + stderr };
    } catch (err) {
      const e = err as { code: number; stdout: string; stderr: string };
      return { code: e.code, out: e.stdout + e.stderr };
    }
  };

  it('exits 0 as the superuser, 1 under row-level security, 2 with no URL, and never prints a password', async () => {
    const good = await run({ RESTORE_CHECK_URL: superUrl }, ['--label', 'scratch']);
    expect(good.code).toBe(0);
    const host = new URL(superUrl).hostname;
    expect(good.out.split('\n')[0]).toBe(
      `Restore check: scratch · host ${host} · database ${SCRATCH}`,
    );
    expect(good.out).toMatch(/\nRESULT: OK\n$/);

    const blocked = await run({ RESTORE_CHECK_URL: runtimeUrl });
    expect(blocked.code).toBe(1);
    expect(blocked.out).toContain(`FAIL  ${BYPASS_MESSAGE}`);
    expect(blocked.out).not.toMatch(/ rows$/m);

    const missing = await run({});
    expect(missing.code).toBe(2);

    for (const { out } of [good, blocked, missing]) {
      for (const url of [superUrl, runtimeUrl]) {
        const password = decodeURIComponent(new URL(url).password);
        expect(out).not.toContain(password);
        expect(out).not.toContain(url);
      }
    }
  }, 60_000);
});

describe('restore job command', () => {
  // Production and the restored copy, both pointed at the scratch database by
  // name (RESTORE_JOB_DATABASE), as Railway's references would be.
  const job = async (env: Record<string, string>) => {
    try {
      const { stdout, stderr } = await promisify(execFile)(process.execPath, [JOB], {
        env: { PATH: process.env.PATH, RESTORE_JOB_DATABASE: SCRATCH, ...env },
      });
      return { code: 0, out: stdout + stderr };
    } catch (err) {
      const e = err as { code: number; stdout: string; stderr: string };
      return { code: e.code, out: e.stdout + e.stderr };
    }
  };
  /** The service-level URL, pointing at another database, as Railway's does. */
  const servicePointed = (url: string) => withDatabase(url, 'postgres');
  const secrets = [superUrl, runtimeUrl].flatMap((url) => [
    url,
    servicePointed(url),
    // user:password, not the bare password: locally it is the word "postgres".
    `${new URL(url).username}:${new URL(url).password}`,
  ]);

  it('exits 2 naming the missing variable, never a value', async () => {
    const none = await job({});
    expect(none.code).toBe(2);
    expect(none.out).toContain('BASELINE_DATABASE_URL is not set.');
    expect(none.out).toContain('RESTORED_DATABASE_URL is not set.');
    expect(none.out).not.toContain('RESTORE JOB:');

    const bad = await job({
      BASELINE_DATABASE_URL: servicePointed(superUrl),
      RESTORED_DATABASE_URL: 'mysql://user:hunter2@host/db',
    });
    expect(bad.code).toBe(2);
    expect(bad.out).toContain('RESTORED_DATABASE_URL is not a postgres:// URL.');
    for (const secret of [...secrets, 'hunter2']) expect(bad.out).not.toContain(secret);
  });

  it('passes when both are superuser URLs: both checks, a comparison, RESTORE JOB: PASS', async () => {
    const res = await job({
      BASELINE_DATABASE_URL: servicePointed(superUrl),
      RESTORED_DATABASE_URL: servicePointed(superUrl),
    });
    expect(res.code).toBe(0);
    const host = new URL(superUrl).hostname;
    expect(res.out).toContain(`Restore check: production · host ${host} · database ${SCRATCH}`);
    expect(res.out).toContain(`Restore check: restored · host ${host} · database ${SCRATCH}`);
    expect(res.out.match(/^RESULT: OK$/gm)).toHaveLength(2);
    expect(res.out).toContain('COMPARISON (row counts: production baseline vs restored copy)');
    expect(res.out).toMatch(/^INFO {2}visits: baseline \d+, restored \d+ \(same\)$/m);
    expect(res.out).toMatch(/^INFO {2}latest visit: baseline \S+, restored \S+$/m);
    expect(res.out).not.toMatch(/^WARN/m);
    expect(res.out.trimEnd().split('\n').at(-1)).toBe('RESTORE JOB: PASS');
    for (const secret of secrets) expect(res.out).not.toContain(secret);
  });

  it('fails when one side is an RLS-bound login, and still checks the other', async () => {
    const res = await job({
      BASELINE_DATABASE_URL: servicePointed(runtimeUrl),
      RESTORED_DATABASE_URL: servicePointed(superUrl),
    });
    expect(res.code).toBe(1);
    expect(res.out).toContain(`FAIL  ${BYPASS_MESSAGE}`);
    // The restored side was still checked in full.
    expect(res.out).toContain('Restore check: restored');
    expect(res.out.match(/^RESULT: OK$/gm)).toHaveLength(1);
    expect(res.out).toMatch(/^INFO {2}visits: \d+ rows$/m);
    expect(res.out).toContain('INFO  no comparison: the production check did not count its tables');
    expect(res.out.trimEnd().split('\n').at(-1)).toBe('RESTORE JOB: FAIL');
    for (const secret of secrets) expect(res.out).not.toContain(secret);
  });

  it('compares counts for a person: more rows in the copy or a missing table is a WARN, never a FAIL', () => {
    const result = (counts: Record<string, number>, latestVisit: string): RestoreCheckResult => ({
      lines: [],
      ok: true,
      counts,
      latest: { 'latest visit': latestVisit },
    });
    const lines = compareRestore(
      result(
        { visits: 120, signatures: 40, audit_log: 9, old_table: 1 },
        '2026-12-11T15:00:00.000Z',
      ),
      result(
        { visits: 118, signatures: 41, audit_log: 9, new_table: 0 },
        '2026-12-11T14:58:00.000Z',
      ),
    );
    expect(lines).toEqual([
      { status: 'INFO', text: 'audit_log: baseline 9, restored 9 (same)' },
      { status: 'WARN', text: 'new_table: only in the restored copy' },
      { status: 'WARN', text: 'old_table: only in production' },
      {
        status: 'WARN',
        text: 'signatures: baseline 40, restored 41 (+1): the copy has more rows than production',
      },
      { status: 'INFO', text: 'visits: baseline 120, restored 118 (-2)' },
      {
        status: 'INFO',
        text: 'latest visit: baseline 2026-12-11T15:00:00.000Z, restored 2026-12-11T14:58:00.000Z',
      },
    ]);
    expect(lines.some((l) => (l.status as string) === 'FAIL')).toBe(false);
    expect(compareRestore(null, result({ visits: 1 }, 'none'))).toEqual([
      { status: 'INFO', text: 'no comparison: the production check did not count its tables' },
    ]);
  });
});
