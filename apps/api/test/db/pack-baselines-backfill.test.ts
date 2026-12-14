// 0032's backfill (decision 0069): a site set up before it gets the pack and
// version its audit log names, and no content, so Setup calls it unknown
// rather than guessing. Built the way production was: migrations up to the one
// before, sites in that era's shape, then 0032 as the owner role, under the
// same forced row-level security as the release.
import { randomUUID } from 'node:crypto';
import { copyFile, mkdtemp, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { migrate, MIGRATIONS_DIR } from '../../src/db/migrate.ts';
import { provision } from '../../src/db/provision.ts';
import { adminClient, ownerClient } from '../support/db.ts';
import { TEST_DB, useDatabase } from '../support/env.ts';

useDatabase('site_entry_test_pack_backfill');

const BACKFILL = '0032_pack_baselines.sql';
const BEFORE = `${String(Number(BACKFILL.slice(0, 4)) - 1).padStart(4, '0')}_~`;

let owner: pg.Client;
let admin: pg.Client;
let dir: string;
const orgs: Record<string, string> = {};

async function migrateThrough(upTo: string): Promise<string[]> {
  for (const name of (await readdir(MIGRATIONS_DIR)).filter((n) => n.endsWith('.sql'))) {
    if (name <= upTo) await copyFile(join(MIGRATIONS_DIR, name), join(dir, name));
  }
  return migrate(TEST_DB.ownerUrl, { dir });
}

/** An organization of the era before 0032, with these audit entries, written under its own tenant. */
async function seedOrg(name: string, audit: { action: string; subject: string; data: object }[]) {
  const org = randomUUID();
  await owner.query('BEGIN');
  await owner.query(`SELECT set_config('app.org_id', $1, true)`, [org]);
  await owner.query(`INSERT INTO organizations (id, name) VALUES ($1, $2)`, [org, name]);
  for (const [i, a] of audit.entries()) {
    await owner.query(
      `INSERT INTO audit_log (org_id, actor_type, action, subject_type, subject_id, data, occurred_at)
       VALUES ($1, 'system', $2, 'pack', $3, $4, now() + make_interval(secs => $5))`,
      [org, a.action, a.subject, JSON.stringify(a.data), i],
    );
  }
  await owner.query('COMMIT');
  orgs[name] = org;
}

beforeAll(async () => {
  const lock = new pg.Client({ connectionString: TEST_DB.adminUrl });
  await lock.connect();
  try {
    await lock.query(`SELECT pg_advisory_lock(hashtext('test.provision'))`);
    await provision({
      adminUrl: TEST_DB.adminUrl,
      ownerUrl: TEST_DB.ownerUrl,
      runtimeUrl: TEST_DB.runtimeUrl,
      recreate: true,
    });
  } finally {
    await lock.end();
  }
  dir = await mkdtemp(join(tmpdir(), 'pack-backfill-'));
  expect(await migrateThrough(BEFORE)).not.toContain(BACKFILL);
  owner = await ownerClient();
  admin = await adminClient();
  await seedOrg('food', [
    { action: 'pack.applied', subject: 'food_plant', data: { version: 3 } },
    // A later entry never replaces what the site started from.
    { action: 'pack.applied', subject: 'starter', data: { version: 9 } },
  ]);
  await seedOrg('no version', [{ action: 'pack.applied', subject: 'starter', data: {} }]);
  await seedOrg('odd version', [
    { action: 'pack.applied', subject: 'starter', data: { version: '1; DROP' } },
  ]);
  await seedOrg('no pack entry', [{ action: 'settings.updated', subject: 'x', data: {} }]);
  expect(await migrateThrough(BACKFILL)).toEqual([BACKFILL]);
}, 120_000);

afterAll(async () => {
  await owner.end();
  await admin.end();
  await rm(dir, { recursive: true, force: true });
});

describe('0032, run as the owner under forced RLS', () => {
  it('records the pack and version each site started from, and never content', async () => {
    const { rows } = await admin.query<{
      org_id: string;
      pack_id: string;
      pack_version: number | null;
      setup: string | null;
      content: unknown;
      reason: string;
    }>(`SELECT org_id, pack_id, pack_version, setup, content, reason FROM pack_baselines`);
    const byOrg = Object.fromEntries(rows.map(({ org_id, ...r }) => [org_id, r]));
    const unknown = { setup: null, content: null, reason: 'backfill' };
    expect(byOrg).toEqual({
      [orgs.food ?? '']: { pack_id: 'food_plant', pack_version: 3, ...unknown },
      [orgs['no version'] ?? '']: { pack_id: 'starter', pack_version: null, ...unknown },
      [orgs['odd version'] ?? '']: { pack_id: 'starter', pack_version: null, ...unknown },
    });
  });

  it('leaves every table forced again', async () => {
    const { rows } = await admin.query<{ relname: string }>(
      `SELECT c.relname FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
        WHERE n.nspname = 'public' AND c.relkind = 'r' AND NOT c.relforcerowsecurity`,
    );
    expect(rows).toEqual([]);
  });
});
