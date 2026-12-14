// Release prints the read-only screening count before migrations (PR #98),
// as the owner role it already uses, and never lets the count stop a deploy.
// The database is built with every migration but the last, so release has one
// to apply; a visit holds a screening answer in the shape stored before 0011,
// with a name, an email and answer text that must never reach the log.
import { execFile } from 'node:child_process';
import { copyFile, mkdtemp, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Database } from '../../src/db/database.ts';
import { migrate, MIGRATIONS_DIR } from '../../src/db/migrate.ts';
import { provision } from '../../src/db/provision.ts';
import {
  releaseDatabase,
  releaseScreeningCheck,
  safeReason,
  SCREENING_CHECK_UNTIL,
} from '../../src/db/release-screening.ts';
import { withTenant } from '../../src/db/tenant.ts';
import { adminClient, createOrg, runtimeDatabase } from '../support/db.ts';
import { TEST_DB, useDatabase } from '../support/env.ts';
import { makeVisit } from '../support/factories.ts';

useDatabase('site_entry_test_release_screening');

const run = promisify(execFile);
const BEFORE = new Date(SCREENING_CHECK_UNTIL.getTime() - 86_400_000);
const SECRET = {
  first: 'Quixotella',
  last: 'Zanzibarova',
  email: 'quixotella.private@example.test',
  answer: 'zebra_crossing_ok',
  label: 'Zebra Crossing Label',
  company: 'Hushhush Holdings',
};

let db: Database;
let admin: pg.Client;
let dir: string;
let last: string;
const ids: string[] = [];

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
  // Every migration but the last, so release has one to apply.
  const names = (await readdir(MIGRATIONS_DIR)).filter((n) => n.endsWith('.sql')).sort();
  last = names.at(-1) ?? '';
  dir = await mkdtemp(join(tmpdir(), 'release-screening-'));
  for (const name of names.slice(0, -1))
    await copyFile(join(MIGRATIONS_DIR, name), join(dir, name));
  await migrate(TEST_DB.ownerUrl, { dir });

  db = runtimeDatabase();
  admin = await adminClient();
  const org = await createOrg(db, SECRET.company);
  const visit = await withTenant(db, org, (tx) => makeVisit(tx, org));
  const { rows } = await admin.query<{ person_id: string; visitor_type_id: string }>(
    'SELECT person_id, visitor_type_id FROM visits WHERE id = $1',
    [visit],
  );
  const { person_id: person, visitor_type_id: type } = rows[0] ?? {};
  ids.push(org, visit, person ?? '', type ?? '');
  await admin.query(
    'UPDATE people SET first_name = $2, last_name = $3, email = $4, company = $5 WHERE id = $1',
    [person, SECRET.first, SECRET.last, SECRET.email, SECRET.company],
  );
  await admin.query('UPDATE visitor_types SET questions = $2 WHERE id = $1', [
    type,
    JSON.stringify([
      { key: 'symptoms', type: 'yes_no', label: { en: 'Symptoms?' }, allowedAnswer: SECRET.answer },
    ]),
  ]);
  // The visit guard allows only sign-out changes; set-up writes the old shape past it.
  await admin.query('SET session_replication_role = replica');
  await admin.query(`UPDATE visits SET host_name = $2, answers = $3 WHERE id = $1`, [
    visit,
    `${SECRET.first} ${SECRET.last}`,
    JSON.stringify([
      { key: 'symptoms', label: 'Symptoms?', answer: SECRET.answer, answerLabel: SECRET.label },
    ]),
  ]);
  await admin.query('SET session_replication_role = DEFAULT');
}, 120_000);

afterAll(async () => {
  await admin.end();
  await db.destroy();
  await rm(dir, { recursive: true, force: true });
});

const leaks = (text: string): string[] =>
  [...Object.values(SECRET), ...ids, TEST_DB.ownerUrl, 'test_owner_password'].filter((s) =>
    text.toLowerCase().includes(s.toLowerCase()),
  );

describe('release', () => {
  it('logs a failing check as one line, then applies the pending migration', async () => {
    const lines: string[] = [];
    const applied = await releaseDatabase({
      url: TEST_DB.ownerUrl,
      log: (l) => lines.push(l),
      now: BEFORE,
      check: () => {
        throw new Error(`boom at ${TEST_DB.ownerUrl}`);
      },
    });
    expect(applied).toEqual([last]);
    expect(lines[0]).toBe('SCREENING CHECK: ERROR boom at [connection string]');
    expect(lines.indexOf(`applied ${last}`)).toBeGreaterThan(0);
    expect(leaks(lines.join('\n'))).toEqual([]);
  });

  it('prints the count before migrations, as the owner switched to app_resolver, with nothing personal in it', async () => {
    const { stdout, stderr } = await run(process.execPath, ['scripts/release.ts'], {
      env: { PATH: process.env.PATH, MIGRATION_DATABASE_URL: TEST_DB.ownerUrl },
    });
    const out = `${stdout}\n${stderr}`;
    const lines = stdout.trim().split('\n');
    const done = lines.indexOf('Database schema is up to date.');
    expect(done).toBeGreaterThan(-1);
    if (new Date() < SCREENING_CHECK_UNTIL) {
      const verdict = lines.indexOf('SCREENING CHECK: STORED');
      expect(verdict).toBeGreaterThan(-1);
      expect(verdict).toBeLessThan(done);
      expect(out).toContain('read as app_resolver');
      expect(out).toMatch(/visits still holding a screening answer: 1 \(1 answers\)/);
    } else {
      expect(out).not.toContain('SCREENING CHECK');
    }
    expect(leaks(out)).toEqual([]);
  });
});

describe('the screening check in release', () => {
  it('refuses, in the log, a login that cannot see past RLS, and prints no count', async () => {
    const lines: string[] = [];
    await releaseScreeningCheck({
      url: TEST_DB.runtimeUrl,
      log: (l) => lines.push(l),
      now: BEFORE,
    });
    expect(lines.at(-1)).toBe('SCREENING CHECK: REFUSED');
    expect(lines.join('\n')).not.toMatch(/holding a screening answer/);
  });

  it('logs an unreachable database as one line, without the URL', async () => {
    const lines: string[] = [];
    const url = 'postgres://someone:hunter2secret@127.0.0.1:1/nowhere';
    await releaseScreeningCheck({ url, log: (l) => lines.push(l), now: BEFORE });
    expect(lines).toHaveLength(1);
    expect(lines[0]).toMatch(/^SCREENING CHECK: ERROR /);
    expect(lines[0]).not.toContain('hunter2secret');
  });

  it('does nothing from its cutoff date on', async () => {
    const lines: string[] = [];
    let called = false;
    await releaseScreeningCheck({
      url: TEST_DB.ownerUrl,
      log: (l) => lines.push(l),
      now: SCREENING_CHECK_UNTIL,
      check: () => {
        called = true;
        throw new Error('should not run');
      },
    });
    expect({ lines, called }).toEqual({ lines: [], called: false });
  });

  it('keeps connection strings and passwords out of an error reason', () => {
    expect(
      safeReason({
        code: '28P01',
        message: 'password authentication failed for postgres://a:b@h/d',
      }),
    ).toBe('28P01 password authentication failed for [connection string]');
  });
});
