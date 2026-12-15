// Our own check-in record (decision 0075): what is counted, that counting
// writes nothing on a check-in's own path, the public page's threshold and
// site minimum, that no site's data is reachable from it, and its rate limit.
// Its own database, so the counts and the sums are this file's alone.
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { SignInResponse } from '@app/shared';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { sql } from 'kysely';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createDatabase, type Database } from '../../src/db/database.ts';
import { withTenant } from '../../src/db/tenant.ts';
import { checkInCounter } from '../../src/domain/check-in-counts.ts';
import { DEMO_ENTRY_TOKEN } from '../../src/domain/demo.ts';
import { createCustomer, type CreatedCustomer } from '../../src/domain/setup.ts';
import { loadPacks } from '../../src/packs/catalog.ts';
import { readRecord } from '../../src/routes/record.ts';
import { buildServer } from '../../src/server.ts';
import type { Pair } from '../../src/site/competitors.ts';
import { PUBLIC_PAGES } from '../../src/site/registry.ts';
import {
  MIN_CHECK_INS,
  MIN_SITES,
  RECORD_PATH,
  RECORD_TEXT,
  recordPage,
} from '../../src/site/record.ts';
import type { Storage } from '../../src/storage/index.ts';
import { postgresStorage } from '../../src/storage/postgres.ts';
import { runtimeDatabase } from '../support/db.ts';
import { fromOurSite } from '../support/http.ts';
import { isolatedDatabase } from '../support/isolated.ts';
import { typeByKey, validSignIn } from '../support/sign-in.ts';
import { EntryConfig } from '@app/shared';

isolatedDatabase('check_in_record');

const packs = loadPacks();
const starter = packs.get('starter');
if (!starter) throw new Error('no starter pack');

// The bucket's mode is read on every entry-config load: a switch that makes
// it throw turns that answer into a 500, as a broken dependency would.
let bucketBroken = false;
const base = postgresStorage();
const storage = Object.create(base, {
  mode: {
    get: () => {
      if (bucketBroken) throw new Error('bucket gone');
      return base.mode;
    },
  },
}) as Storage;

let db: Database;
let app: FastifyInstance;
beforeAll(async () => {
  db = runtimeDatabase();
  // The timer never writes mid-test: each test flushes when it means to.
  app = await buildServer({
    db,
    logLevel: 'silent',
    demoEnabled: true,
    storage,
    checkInFlushEveryMs: 3_600_000,
  });
});
afterAll(async () => {
  await app.close();
  await db.destroy();
});

let ip = 0;
const nextIp = () => `10.9.${Math.floor(++ip / 250)}.${ip % 250}`;

const SITE_NAME = 'Quarry Lane Cold Storage';
const PLANT_NAME = 'Dock 7 North';
const newSite = () =>
  createCustomer(db, {
    organizationName: SITE_NAME,
    locationName: PLANT_NAME,
    timezone: 'America/Denver',
    pack: starter,
  });

const config = async (token: string) => {
  const res = await app.inject({
    method: 'GET',
    url: `/api/entry/${token}`,
    remoteAddress: nextIp(),
  });
  expect(res.statusCode).toBe(200);
  return EntryConfig.parse(res.json());
};

const signIn = (token: string, body: unknown) =>
  app.inject({
    method: 'POST',
    headers: fromOurSite,
    url: `/api/entry/${token}/visits`,
    payload: body as object,
    remoteAddress: nextIp(),
  });

const countsOf = (c: CreatedCustomer) =>
  withTenant(db, c.orgId, (tx) =>
    tx
      .selectFrom('check_in_counts')
      .select(['location_id', 'started', 'finished', 'errors'])
      .execute(),
  );

describe('counting', () => {
  it('counts a finished check-in as started and finished, and writes nothing until the flush', async () => {
    const c = await newSite();
    const res = await signIn(
      c.entryToken,
      validSignIn(typeByKey(await config(c.entryToken), 'guest'), 'en'),
    );
    expect(SignInResponse.parse(res.json()).outcome).toBe('signed_in');
    // The check-in itself wrote no count.
    expect(await countsOf(c)).toEqual([]);
    await app.checkIns.flush();
    expect(await countsOf(c)).toEqual([
      { location_id: c.locationId, started: 1, finished: 1, errors: 0 },
    ]);
  });

  it('counts a refusal by a screening answer as started: neither finished nor an error', async () => {
    const c = await newSite();
    const request = validSignIn(typeByKey(await config(c.entryToken), 'guest'), 'en');
    request.answers.illness = 'yes';
    const res = await signIn(c.entryToken, request);
    expect(SignInResponse.parse(res.json()).outcome).toBe('blocked');
    await app.checkIns.flush();
    expect(await countsOf(c)).toEqual([
      { location_id: c.locationId, started: 1, finished: 0, errors: 0 },
    ]);
  });

  it('counts a refused request (400) as started, not finished', async () => {
    const c = await newSite();
    const request = validSignIn(typeByKey(await config(c.entryToken), 'guest'), 'en');
    request.signatures = [];
    expect((await signIn(c.entryToken, request)).statusCode).toBe(400);
    await app.checkIns.flush();
    expect(await countsOf(c)).toEqual([
      { location_id: c.locationId, started: 1, finished: 0, errors: 0 },
    ]);
  });

  it('counts a server error on a visitor’s phone in memory: no write on the failing path', async () => {
    const c = await newSite();
    bucketBroken = true;
    try {
      const res = await app.inject({
        method: 'GET',
        url: `/api/entry/${c.entryToken}`,
        remoteAddress: nextIp(),
      });
      expect(res.statusCode).toBe(500);
    } finally {
      bucketBroken = false;
    }
    expect(await countsOf(c)).toEqual([]);
    await app.checkIns.flush();
    expect(await countsOf(c)).toEqual([
      { location_id: c.locationId, started: 0, finished: 0, errors: 1 },
    ]);
  });

  it('never counts the demo site', async () => {
    const demo = await config(DEMO_ENTRY_TOKEN);
    const res = await app.inject({
      method: 'POST',
      url: `/api/entry/${DEMO_ENTRY_TOKEN}/visits`,
      headers: fromOurSite,
      remoteAddress: nextIp(),
      payload: {
        ...validSignIn(typeByKey(demo, 'visitor'), 'en', { firstName: 'Sam', lastName: 'Rivera' }),
        hostId: demo.site.hosts[0]?.id,
      },
    });
    expect(SignInResponse.parse(res.json()).outcome).toBe('signed_in');
    await app.checkIns.flush();
    const { rows } = await sql<{ id: string }>`SELECT app.demo_organization() AS id`.execute(db);
    const demoOrg = rows[0]?.id ?? '';
    expect(demoOrg).not.toBe('');
    const demoRows = await withTenant(db, demoOrg, (tx) =>
      tx.selectFrom('check_in_counts').selectAll().execute(),
    );
    expect(demoRows).toEqual([]);
  });

  it('keeps sums it could not write and writes them with the next flush', async () => {
    const c = await newSite();
    const counter = checkInCounter(db, app.log, { flushEveryMs: 3_600_000 });
    // A site id with no location yet: the write fails on its foreign key.
    const locationId = randomUUID();
    const request = {
      entry: { orgId: c.orgId, locationId, entryPointId: randomUUID(), demo: false },
      routeOptions: { config: { checkInStart: true } },
      checkInFinished: true,
    } as unknown as FastifyRequest;
    counter.count(request, { statusCode: 200 } as FastifyReply);
    counter.count(request, { statusCode: 200 } as FastifyReply);
    await counter.flush();
    expect(await countsOf(c)).toEqual([]);
    await withTenant(db, c.orgId, (tx) =>
      tx
        .insertInto('locations')
        .values({ id: locationId, org_id: c.orgId, name: 'Annex', timezone: 'America/Denver' })
        .execute(),
    );
    await counter.close();
    expect(await countsOf(c)).toEqual([
      { location_id: locationId, started: 2, finished: 2, errors: 0 },
    ]);
  });
});

// ── The sums and the page ──────────────────────────────────────────────────
// Each case writes its rows on days of its own, far from today and from each
// other, so no case reads another's.
let dayBase = Date.UTC(2101, 0, 1);
const window = () => {
  dayBase += 400 * 86_400_000;
  const through = new Date(dayBase).toISOString().slice(0, 10);
  const day = (offset: number) =>
    new Date(dayBase + offset * 86_400_000).toISOString().slice(0, 10);
  return { through, day };
};

const put = (c: CreatedCustomer, day: string, started: number, finished = started, errors = 0) =>
  withTenant(db, c.orgId, (tx) =>
    tx
      .insertInto('check_in_counts')
      .values({ org_id: c.orgId, location_id: c.locationId, day, started, finished, errors })
      .execute(),
  );

let sites: CreatedCustomer[] = [];
beforeAll(async () => {
  sites = [];
  for (let i = 0; i < MIN_SITES; i++) sites.push(await newSite());
});
const site = (i: number) => {
  const s = sites[i];
  if (!s) throw new Error(`no site ${String(i)}`);
  return s;
};

describe('app.check_in_record', () => {
  it('sums the 30 days ending the given day, across every site but the demo', async () => {
    const { through, day } = window();
    await put(site(0), day(0), 10, 9, 1);
    await put(site(1), day(-29), 20, 18, 2);
    // Outside the window: the day after, and the 31st day back.
    await put(site(2), day(1), 1000);
    await put(site(3), day(-30), 1000);
    // The demo site, even with rows of its own, never counts.
    const { rows } = await sql<{ id: string }>`SELECT app.demo_organization() AS id`.execute(db);
    const demoOrg = rows[0]?.id ?? '';
    await withTenant(db, demoOrg, async (tx) => {
      const loc = await tx.selectFrom('locations').select('id').executeTakeFirstOrThrow();
      await tx
        .insertInto('check_in_counts')
        .values({
          org_id: demoOrg,
          location_id: loc.id,
          day: day(0),
          started: 5000,
          finished: 5000,
        })
        .execute();
    });
    expect(await readRecord(db, through)).toEqual({
      state: 'read',
      through,
      started: 30,
      finished: 27,
      errors: 3,
      sites: 2,
    });
  });

  it('gives back sums and a count of sites: no row, no site, no name', async () => {
    const { through, day } = window();
    await put(site(0), day(0), 4);
    const { rows } = await sql<Record<string, unknown>>`
      SELECT * FROM app.check_in_record(${through}::date)`.execute(db);
    expect(rows).toHaveLength(1);
    expect(Object.keys(rows[0] ?? {}).sort()).toEqual(['errors', 'finished', 'sites', 'started']);
  });

  it('is the API role’s one way to the counts: with no site chosen, the table shows nothing', async () => {
    const { day } = window();
    await put(site(0), day(0), 4);
    const { rows } = await sql`SELECT * FROM check_in_counts`.execute(db);
    expect(rows).toEqual([]);
  });
});

describe('the page', () => {
  const pageAt = async (through: string) => {
    const server = await buildServer({
      db,
      logLevel: 'silent',
      now: () => new Date(Date.parse(`${through}T12:00:00Z`) + 86_400_000),
    });
    try {
      const res = await server.inject({ method: 'GET', url: RECORD_PATH, remoteAddress: nextIp() });
      return { status: res.statusCode, html: res.body, headers: res.headers };
    } finally {
      await server.close();
    }
  };
  const PENDING = RECORD_TEXT.pending.en;

  it('says when it will publish, in the owner’s words, with the threshold the code uses', () => {
    expect(PENDING).toBe('We publish this once there are at least 1,000 check-ins in 30 days.');
    expect(PENDING).toContain(MIN_CHECK_INS.toLocaleString('en-US'));
  });

  it('waits below 1,000 check-ins started, and publishes at 1,000', async () => {
    const below = window();
    for (let i = 0; i < MIN_SITES; i++) await put(site(i), below.day(-i), i === 0 ? 199 : 200);
    const waiting = await pageAt(below.through);
    expect(waiting.status).toBe(200);
    expect(waiting.html).toContain(PENDING);
    expect(waiting.html).not.toContain('<table>');

    const at = window();
    for (let i = 0; i < MIN_SITES; i++) await put(site(i), at.day(-i), 200, 190, 3);
    const shown = await pageAt(at.through);
    expect(shown.status).toBe(200);
    expect(shown.html).not.toContain(PENDING);
    expect(shown.html).toMatch(/<th scope="row">Started<\/th><td>1,000<\/td>/);
    expect(shown.html).toMatch(/<th scope="row">Finished<\/th><td>950<\/td>/);
    expect(shown.html).toMatch(/<th scope="row">Ended on a server error<\/th><td>15<\/td>/);
  });

  it(`waits, whatever the total, until ${String(MIN_SITES)} sites have check-ins: one site is never readable from it`, async () => {
    const few = window();
    for (let i = 0; i < MIN_SITES - 1; i++) await put(site(i), few.day(0), 5000);
    const waiting = await pageAt(few.through);
    expect(waiting.html).toContain(PENDING);
    expect(waiting.html).not.toContain('20,000');
  });

  it('shows no site’s name, id or own numbers', async () => {
    const { through, day } = window();
    const counts = [401, 202, 203, 204, 205];
    for (let i = 0; i < MIN_SITES; i++) await put(site(i), day(0), counts[i] ?? 0);
    const { html } = await pageAt(through);
    expect(html).toContain('1,215');
    for (const s of sites) {
      for (const secret of [s.orgId, s.locationId, s.entryToken])
        expect(html).not.toContain(secret);
    }
    expect(html).not.toContain(SITE_NAME);
    expect(html).not.toContain(PLANT_NAME);
    for (const n of counts) expect(html).not.toContain(`>${String(n)}<`);
  });

  it('reads app.check_in_record and nothing else: no tenant, no table', () => {
    for (const file of ['../../src/routes/record.ts', '../../src/site/record.ts']) {
      const source = readFileSync(new URL(file, import.meta.url), 'utf8');
      expect(source, file).not.toMatch(/withTenant|selectFrom|insertInto|updateTable|deleteFrom/);
      expect(source.match(/app\.[a-z]+_[a-z_]+\(/g) ?? [], file).toEqual(
        file.includes('routes') ? ['app.check_in_record('] : [],
      );
    }
  });

  it('says it is not an uptime figure or a promise', () => {
    const html = recordPage(
      { state: 'read', through: '2026-12-13', started: 0, finished: 0, errors: 0, sites: 0 },
      'https://app.entrisa.test',
    );
    expect(html).toContain('It is not an uptime figure');
    expect(html).not.toMatch(/\b(guarantee|uptime of|SLA|99\.)/i);
  });

  it('answers 503, never stale numbers, when the sums cannot be read', async () => {
    // Nothing listens on port 1: every read fails at once.
    const broken = createDatabase('postgres://nobody:nothing@127.0.0.1:1/none', { max: 1 });
    const server = await buildServer({ db: broken, logLevel: 'silent' });
    try {
      const res = await server.inject({ method: 'GET', url: RECORD_PATH, remoteAddress: nextIp() });
      expect(res.statusCode).toBe(503);
      expect(res.headers['cache-control']).toBe('no-store');
      expect(res.body).toContain(RECORD_TEXT.unavailable.en);
    } finally {
      await server.close();
      await broken.destroy();
    }
  });
});

describe('route list and rate limit', () => {
  it('is one public, rate-limited GET, registered as a page', () => {
    const routes = app.routeTable.filter((r) => r.url === RECORD_PATH && r.method !== 'HEAD');
    expect(routes).toEqual([
      expect.objectContaining({ method: 'GET', access: 'public', rateLimited: true }),
    ]);
    expect(PUBLIC_PAGES.find((p) => p.path === RECORD_PATH)).toMatchObject({ group: 'help' });
  });

  it('answers 429 past 60 requests a minute from one address', async () => {
    const remoteAddress = nextIp();
    const statuses: number[] = [];
    for (let i = 0; i < 61; i++)
      statuses.push(
        (await app.inject({ method: 'GET', url: RECORD_PATH, remoteAddress })).statusCode,
      );
    expect(statuses.slice(0, 60).every((s) => s === 200)).toBe(true);
    expect(statuses[60]).toBe(429);
  });
});

describe('the words', () => {
  it('keeps every English and Spanish pair whole, placeholders matching', () => {
    const placeholders = (s: string) => [...s.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort();
    for (const [key, pair] of Object.entries(RECORD_TEXT) as [string, Pair][]) {
      expect(Object.keys(pair).sort(), key).toEqual(['en', 'es']);
      expect(pair.en.trim(), key).not.toBe('');
      expect(pair.es.trim(), key).not.toBe('');
      expect(placeholders(pair.es), key).toEqual(placeholders(pair.en));
    }
  });

  it('marks every Spanish string as waiting for a native read', () => {
    const lines = readFileSync(new URL('../../src/site/record.ts', import.meta.url), 'utf8').split(
      '\n',
    );
    lines.forEach((line, i) => {
      if (!/\bes: [`'"]/.test(line)) return;
      const near = lines.slice(Math.max(0, i - 2), i + 1).join('\n');
      expect(near, `record.ts:${String(i + 1)}`).toContain('// es: needs a native read');
    });
  });

  it('uses none of the owner’s banned words', () => {
    for (const [key, pair] of Object.entries(RECORD_TEXT) as [string, Pair][])
      for (const text of [pair.en, pair.es])
        expect(text, key).not.toMatch(/\b(only|cheapest|lowest|certified|compliant)\b/i);
  });
});
