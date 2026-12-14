// 0011's screening rewrite changed nothing, and 0031 does it (decision 0021,
// docs/screening-scrub.md). A database is built the way production was:
// migrations up to 0010, visits stored in the shape of that time, then every
// later migration up to the one before the scrub, as the owner role, exactly
// as the release does. Row-level security is forced, so 0011 must leave every
// row untouched (same xmin). The scrub then rewrites exactly the screening
// answers, in every organization, and a second run changes nothing. The
// read-only screening check counts the same rows before and after.
import { createHash, randomUUID } from 'node:crypto';
import { copyFile, mkdtemp, readdir, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { migrate, MIGRATIONS_DIR } from '../../src/db/migrate.ts';
import { provision } from '../../src/db/provision.ts';
import { runScreeningCheck } from '../../src/db/screening-check.ts';
import { adminClient, ownerClient } from '../support/db.ts';
import { TEST_DB, useDatabase } from '../support/env.ts';

useDatabase('site_entry_test_screening_scrub');

const SCRUB = '0031_screening_scrub.sql';
/** Sorts after every migration numbered before the scrub, and before the scrub. */
const BEFORE_SCRUB = `${String(Number(SCRUB.slice(0, 4)) - 1).padStart(4, '0')}_~`;
const hash = () => createHash('sha256').update(randomUUID()).digest('hex');

// The 0010-era questions of one visitor type: a screening question, an
// ordinary text question, and a yes/no without a required answer.
const QUESTIONS = [
  {
    key: 'symptoms',
    type: 'yes_no',
    label: { en: 'Any symptoms?' },
    allowedAnswer: 'no',
    required: true,
  },
  { key: 'company', type: 'text', label: { en: 'Company' } },
  { key: 'tour', type: 'yes_no', label: { en: 'Here for a tour?' } },
];
const OLD_ANSWERS = [
  { key: 'symptoms', label: 'Any symptoms?', answer: 'no', answerLabel: 'No' },
  { key: 'company', label: 'Company', answer: 'Acme' },
  { key: 'tour', label: 'Here for a tour?', answer: 'yes', answerLabel: 'Yes' },
  // A question since removed from the type: the check counts it, the scrub leaves it.
  { key: 'pregnant', label: 'Removed question', answer: 'no', answerLabel: 'No' },
];
const SCRUBBED = [
  { key: 'symptoms', label: 'Any symptoms?', answer: null, screening: 'passed' },
  OLD_ANSWERS[1],
  OLD_ANSWERS[2],
  OLD_ANSWERS[3],
];

let owner: pg.Client;
let admin: pg.Client;
let dir: string;
const visits: { old: string[]; closed: string[]; empty: string[]; passed: string[] } = {
  old: [],
  closed: [],
  empty: [],
  passed: [],
};

/** Applies the repository's migrations whose names sort before `upTo` (or are it). */
async function migrateThrough(upTo: string): Promise<string[]> {
  for (const name of (await readdir(MIGRATIONS_DIR)).filter((n) => n.endsWith('.sql'))) {
    if (name <= upTo) await copyFile(join(MIGRATIONS_DIR, name), join(dir, name));
  }
  return migrate(TEST_DB.ownerUrl, { dir });
}

/** One organization of the 0010 era, seeded under its own tenant as the API would. */
async function seedOrg(): Promise<{ org: string }> {
  const org = randomUUID();
  await owner.query('BEGIN');
  await owner.query(`SELECT set_config('app.org_id', $1, true)`, [org]);
  await owner.query(`INSERT INTO organizations (id, name) VALUES ($1, 'Seed Co')`, [org]);
  const loc = await owner.query<{ id: string }>(
    `INSERT INTO locations (org_id, name, timezone) VALUES ($1, 'Plant', 'America/Denver') RETURNING id`,
    [org],
  );
  const ep = await owner.query<{ id: string }>(
    `INSERT INTO entry_points (org_id, location_id, kind, label, token_hash)
     VALUES ($1, $2, 'qr', 'Gate', $3) RETURNING id`,
    [org, loc.rows[0]?.id, hash()],
  );
  const type = await owner.query<{ id: string }>(
    `INSERT INTO visitor_types (org_id, key, name, questions)
     VALUES ($1, 'visitor', '{"en": "Visitor"}', $2) RETURNING id`,
    [org, JSON.stringify(QUESTIONS)],
  );
  const person = await owner.query<{ id: string }>(
    `INSERT INTO people (org_id, first_name, last_name) VALUES ($1, 'Pat', 'Doe') RETURNING id`,
    [org],
  );
  const insertVisit = async (answers: unknown[], closed: boolean) =>
    (
      await owner.query<{ id: string }>(
        `INSERT INTO visits (org_id, location_id, entry_point_id, person_id, visitor_type_id,
                             language, answers, pass_token_hash, signed_in_at,
                             signed_out_at, signed_out_method)
         VALUES ($1, $2, $3, $4, $5, 'en', $6, $7, now() - interval '3 days',
                 CASE WHEN $8 THEN now() - interval '2 days' END, CASE WHEN $8 THEN 'self' END)
         RETURNING id`,
        [
          org,
          loc.rows[0]?.id,
          ep.rows[0]?.id,
          person.rows[0]?.id,
          type.rows[0]?.id,
          JSON.stringify(answers),
          hash(),
          closed,
        ],
      )
    ).rows[0]?.id ?? '';
  visits.old.push(await insertVisit(OLD_ANSWERS, false));
  visits.closed.push(await insertVisit(OLD_ANSWERS, true));
  visits.empty.push(await insertVisit([], false));
  await owner.query('COMMIT');
  return { org };
}

/** Each visit's xmin (changes when the row is rewritten) and answers, read past RLS. */
async function snapshot(): Promise<Map<string, { xmin: string; answers: unknown }>> {
  const { rows } = await admin.query<{ id: string; xmin: string; answers: unknown }>(
    'SELECT id, xmin::text AS xmin, answers FROM visits',
  );
  return new Map(rows.map((r) => [r.id, { xmin: r.xmin, answers: r.answers }]));
}

const orgs: { org: string }[] = [];
let afterSeed: Map<string, { xmin: string; answers: unknown }>;
let after0011: Map<string, { xmin: string; answers: unknown }>;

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
  dir = await mkdtemp(join(tmpdir(), 'screening-scrub-'));
  await migrateThrough('0010_~');
  owner = await ownerClient();
  admin = await adminClient();
  orgs.push(await seedOrg(), await seedOrg());
  afterSeed = await snapshot();
  // Everything production ran before the scrub, 0011 included.
  const applied = await migrateThrough(BEFORE_SCRUB);
  expect(applied).toContain('0011_retention.sql');
  expect(applied).not.toContain(SCRUB);
  after0011 = await snapshot();

  // A visit stored by the API after 0011: already "passed", with its fingerprint.
  for (const [i, { org }] of orgs.entries()) {
    await owner.query('BEGIN');
    await owner.query(`SELECT set_config('app.org_id', $1, true)`, [org]);
    const { rows } = await owner.query<{ id: string }>(
      `INSERT INTO visits (org_id, location_id, entry_point_id, person_id, visitor_type_id,
                           language, answers, pass_token_hash, questions_sha256)
       SELECT org_id, location_id, entry_point_id, person_id, visitor_type_id, 'en', $2, $3, $4
         FROM visits WHERE id = $1`,
      [visits.old[i], JSON.stringify(SCRUBBED.slice(0, 3)), hash(), hash()],
    );
    visits.passed.push(rows[0]?.id ?? '');
    await owner.query('COMMIT');
  }
}, 120_000);

afterAll(async () => {
  await owner.end();
  await admin.end();
  await rm(dir, { recursive: true, force: true });
});

describe('0011, run as the owner under forced RLS', () => {
  it('changed zero rows: every visit has its original xmin and answers', () => {
    expect(after0011.size).toBe(afterSeed.size);
    expect(afterSeed.size).toBe(6);
    expect(after0011).toEqual(afterSeed);
  });

  it('left the screening answers stored, as the check reports', async () => {
    const result = await runScreeningCheck(admin);
    expect(result.stored).toBe(4);
    expect(result.unmatched).toBe(4);
    expect(result.ok).toBe(false);
  });
});

describe('the scrub', () => {
  let before: Map<string, { xmin: string; answers: unknown }>;
  let after: Map<string, { xmin: string; answers: unknown }>;
  beforeAll(async () => {
    before = await snapshot();
    expect(await migrateThrough(SCRUB)).toEqual([SCRUB]);
    after = await snapshot();
  });

  it('rewrites the screening answer of every old visit, open or closed, in every organization', () => {
    for (const id of [...visits.old, ...visits.closed]) {
      expect(after.get(id)?.answers).toEqual(SCRUBBED);
      expect(after.get(id)?.xmin).not.toBe(before.get(id)?.xmin);
    }
  });

  it('touches nothing else: visits with no answers, or already "passed", keep their row', () => {
    for (const id of [...visits.empty, ...visits.passed]) {
      expect(after.get(id)).toEqual(before.get(id));
    }
  });

  it('forces row-level security again and re-enables the visit guard', async () => {
    const { rows } = await admin.query<{ relname: string; forced: boolean }>(
      `SELECT relname, relforcerowsecurity AS forced FROM pg_class
        WHERE relname IN ('visits', 'visitor_types') AND relnamespace = 'public'::regnamespace`,
    );
    expect(rows.every((r) => r.forced)).toBe(true);
    const guard = await admin.query<{ enabled: string }>(
      `SELECT tgenabled AS enabled FROM pg_trigger WHERE tgname = 'visits_guard'`,
    );
    expect(guard.rows[0]?.enabled).toBe('O');
  });

  it('leaves no screening answer stored; the removed question stays for a person to decide', async () => {
    const result = await runScreeningCheck(admin);
    expect(result.stored).toBe(0);
    expect(result.unmatched).toBe(4);
    expect(result.ok).toBe(true);
  });

  it('changes nothing when run a second time', async () => {
    const sql = await readFile(join(MIGRATIONS_DIR, SCRUB), 'utf8');
    await owner.query('BEGIN');
    const results = (await owner.query(sql)) as unknown as pg.QueryResult[];
    await owner.query('COMMIT');
    const update = results.find((r) => r.command === 'UPDATE');
    expect(update?.rowCount).toBe(0);
    expect(await snapshot()).toEqual(after);
  });
});

describe('the screening check', () => {
  it('reads as the owner by switching to app_resolver, and counts what the superuser counts', async () => {
    const result = await runScreeningCheck(owner);
    expect(result.lines.map((l) => l.text)).toContain(
      'read as app_resolver: app_resolver (SET LOCAL ROLE from the login)',
    );
    expect({ stored: result.stored, unmatched: result.unmatched }).toEqual({
      stored: 0,
      unmatched: 4,
    });
  });

  it('refuses a login that can neither bypass RLS nor switch, rather than reporting 0', async () => {
    const runtime = new pg.Client({ connectionString: TEST_DB.runtimeUrl });
    await runtime.connect();
    try {
      const result = await runScreeningCheck(runtime);
      expect(result.ok).toBe(false);
      expect(result.stored).toBeNull();
    } finally {
      await runtime.end();
    }
  });
});
