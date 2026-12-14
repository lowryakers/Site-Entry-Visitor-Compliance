// Migration 0030 (decision 0067) against a database that already has
// subscriptions: built to 0029, given a monthly, a yearly and a plan-less
// subscription, then migrated. Every subscription that existed was created at
// the old prices, so monthly becomes 3900 and yearly 39000; one with no plan
// stays without an amount.
import { cp, mkdtemp, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { LEGACY_PRICES } from '@app/shared/plans';
import pg from 'pg';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { migrate, MIGRATIONS_DIR } from '../../src/db/migrate.ts';
import { provision } from '../../src/db/provision.ts';
import type { Database } from '../../src/db/database.ts';
import { adminClient, createOrg, runtimeDatabase } from '../support/db.ts';
import { TEST_DB, useDatabase } from '../support/env.ts';

const MIGRATION = '0030_subscription_price.sql';

useDatabase('site_entry_test_price_backfill');

let db: Database;
let admin: pg.Client;
let before: string;
const orgs: Record<'monthly' | 'yearly' | 'none', string> = { monthly: '', yearly: '', none: '' };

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
  // Every migration before this one, as a database in production has them.
  before = await mkdtemp(join(tmpdir(), 'migrations-before-0030-'));
  for (const name of await readdir(MIGRATIONS_DIR))
    if (name.endsWith('.sql') && name < MIGRATION)
      await cp(join(MIGRATIONS_DIR, name), join(before, name));
  await migrate(TEST_DB.ownerUrl, { dir: before });

  db = runtimeDatabase();
  admin = await adminClient();
  for (const key of Object.keys(orgs) as (keyof typeof orgs)[]) {
    orgs[key] = await createOrg(db, `Backfill ${key}`);
    await admin.query(
      `INSERT INTO subscriptions (org_id, stripe_customer_id, stripe_subscription_id, status, plan, last_event_at)
       VALUES ($1, $2, $3, 'active', $4, now())`,
      [orgs[key], `cus_${key}`, `sub_${key}`, key === 'none' ? null : key],
    );
  }
}, 120_000);

afterAll(async () => {
  await admin.end();
  await db.destroy();
  await rm(before, { recursive: true, force: true });
});

it('backfills 3900 for a monthly row and 39000 for a yearly row, and leaves a plan-less row empty', async () => {
  const { rows: columns } = await admin.query(
    `SELECT 1 FROM information_schema.columns WHERE table_name = 'subscriptions' AND column_name = 'unit_amount_cents'`,
  );
  expect(columns).toEqual([]);

  // This migration alone, so a later one in the repository does not change what is applied.
  await cp(join(MIGRATIONS_DIR, MIGRATION), join(before, MIGRATION));
  expect(await migrate(TEST_DB.ownerUrl, { dir: before })).toEqual([MIGRATION]);

  const { rows } = await admin.query<{ org_id: string; unit_amount_cents: number | null }>(
    'SELECT org_id, unit_amount_cents FROM subscriptions',
  );
  const cents = Object.fromEntries(rows.map((r) => [r.org_id, r.unit_amount_cents]));
  expect(cents[orgs.monthly]).toBe(LEGACY_PRICES.monthly * 100);
  expect(cents[orgs.yearly]).toBe(LEGACY_PRICES.yearly * 100);
  expect(cents[orgs.monthly]).toBe(3900);
  expect(cents[orgs.yearly]).toBe(39000);
  expect(cents[orgs.none]).toBeNull();
});

it('refuses an amount that is not positive', async () => {
  await expect(
    admin.query('UPDATE subscriptions SET unit_amount_cents = 0 WHERE org_id = $1', [orgs.monthly]),
  ).rejects.toThrow(/check constraint/);
});
