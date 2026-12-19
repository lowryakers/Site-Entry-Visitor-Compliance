// Per-location permissions (decision 0106): an admin or staff member given
// some of a site's locations sees and changes only those locations' visits,
// documents, roll call people, entry points and exports; another location's
// visit is "not found"; site-wide Setup and team changes are refused to them;
// owners, unscoped people and one-location sites behave exactly as before.
//
// Two organizations, each with two locations ("Plant 1", made at sign-up, and
// "Dock B", added), and a visitor at each location.
import { randomUUID } from 'node:crypto';
import {
  EntryConfig,
  EntryPointInfos,
  RollCall,
  RollCallSummaries,
  SessionInfo,
  SignInResponse,
  Team,
  VisitDetail,
  VisitSummaries,
} from '@app/shared';
import type { FastifyInstance } from 'fastify';
import { sql } from 'kysely';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Database } from '../../src/db/database.ts';
import { withTenant } from '../../src/db/tenant.ts';
import { hashToken } from '../../src/domain/tokens.ts';
import { EVERY_LOCATION_MESSAGE, FIRST_LOCATION_MESSAGE } from '../../src/http/access.ts';
import { buildServer } from '../../src/server.ts';
import { nextIp, signUpAndSignIn, staffMemberOf, type SignedUp } from '../support/accounts.ts';
import { runtimeDatabase, sqlstateOf } from '../support/db.ts';
import { fromOurSite } from '../support/http.ts';
import { closeOutbox } from '../support/outbox.ts';
import { typeByKey, validSignIn } from '../support/sign-in.ts';

let db: Database;
let app: FastifyInstance;
beforeAll(async () => {
  db = runtimeDatabase();
  app = await buildServer({ db, logLevel: 'silent', allowDraftPacks: true });
});
afterAll(async () => {
  await app.close();
  await db.destroy();
  await closeOutbox();
});

const PDF = Buffer.from('%PDF-1.4\n% a certificate\n').toString('base64');
const siteDay = (offset: number) =>
  new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Denver' }).format(
    new Date(Date.now() + offset * 86_400_000),
  );

const sessionOf = async (cookie: string) => {
  const token = cookie.split('=')[1] ?? '';
  const { rows } = await sql<{
    org_id: string;
    user_id: string;
  }>`SELECT org_id, user_id FROM app.resolve_session(${hashToken(token)})`.execute(db);
  const row = rows[0];
  if (!row) throw new Error('no session');
  return { orgId: row.org_id, userId: row.user_id };
};

const call = (cookie: string, method: string, url: string, payload?: unknown) =>
  app.inject({
    method: method as 'GET',
    url,
    headers: method === 'GET' ? { cookie } : { ...fromOurSite, cookie },
    ...(payload === undefined ? {} : { payload: payload as object }),
  });
const get = (cookie: string, url: string) => call(cookie, 'GET', url);

/** A contractor signs in at an entry point with a certificate; returns the visit's id. */
async function contractorAt(entryToken: string, cookie: string, firstName: string) {
  const config = EntryConfig.parse(
    (await app.inject({ method: 'GET', url: `/api/entry/${entryToken}` })).json(),
  );
  const request = validSignIn(typeByKey(config, 'contractor'), 'en', {
    firstName,
    lastName: 'Visitor',
  });
  const res = await app.inject({
    method: 'POST',
    url: `/api/entry/${entryToken}/visits`,
    headers: fromOurSite,
    remoteAddress: nextIp(),
    payload: { ...request, documents: [{ kind: 'insurance', expiresOn: siteDay(30), data: PDF }] },
  });
  const body = SignInResponse.parse(res.json());
  if (body.outcome !== 'signed_in') throw new Error(`expected signed_in, got ${body.outcome}`);
  const log = VisitSummaries.parse((await get(cookie, '/api/staff/visits')).json());
  const visit = log.find((v) => v.visitorName.startsWith(firstName));
  if (!visit) throw new Error('visit not in the log');
  return visit.id;
}

interface TwoLocationSite extends SignedUp {
  orgId: string;
  plant: string;
  dock: string;
  dockEntryToken: string;
  /** Ana at Plant 1, Bo at Dock B: each a contractor with a certificate. */
  ana: string;
  bo: string;
}

async function twoLocationSite(name: string): Promise<TwoLocationSite> {
  const site = await signUpAndSignIn(app, name);
  const { orgId } = await sessionOf(site.cookie);
  const added = await call(site.cookie, 'POST', '/api/locations', {
    key: randomUUID(),
    name: 'Dock B',
    timezone: 'America/Denver',
  });
  expect(added.statusCode).toBe(200);
  const locations = added.json<{ locations: { id: string; name: string }[] }>().locations;
  const plant = locations.find((l) => l.name === 'Plant 1')?.id ?? '';
  const dock = locations.find((l) => l.name === 'Dock B')?.id ?? '';
  const points = EntryPointInfos.parse((await get(site.cookie, '/api/staff/entry-points')).json());
  const dockUrl = points.find((p) => p.locationName === 'Dock B')?.url ?? '';
  const dockEntryToken = new URL(dockUrl).pathname.split('/').at(-1) ?? '';
  const ana = await contractorAt(site.entryToken, site.cookie, 'Ana');
  const bo = await contractorAt(dockEntryToken, site.cookie, 'Bo');
  return { ...site, orgId, plant, dock, dockEntryToken, ana, bo };
}

/** A new team member of the site, then given these locations by the owner through the API. */
async function memberAt(
  site: TwoLocationSite,
  role: 'staff' | 'admin',
  locations: string[] | null,
): Promise<{ cookie: string; userId: string }> {
  const cookie = await staffMemberOf(db, site, role);
  const { userId } = await sessionOf(cookie);
  if (locations) {
    const res = await call(site.cookie, 'PUT', `/api/staff/team/${userId}`, { role, locations });
    expect(res.statusCode, res.body).toBe(200);
  }
  return { cookie, userId };
}

const names = (visits: { visitorName: string }[]) => visits.map((v) => v.visitorName).sort();
const onSite = async (cookie: string) =>
  names(VisitSummaries.parse((await get(cookie, '/api/staff/on-site')).json()));
const log = async (cookie: string) =>
  names(VisitSummaries.parse((await get(cookie, '/api/staff/visits')).json()));
const documentOf = async (cookie: string, visitId: string) =>
  VisitDetail.parse((await get(cookie, `/api/staff/visits/${visitId}`)).json()).documents[0]
    ?.documentId ?? '';

let a: TwoLocationSite;
let b: TwoLocationSite;
beforeAll(async () => {
  a = await twoLocationSite('North Foods');
  b = await twoLocationSite('South Foods');
});

describe('the data', () => {
  it('cannot point a person at another organization’s user or location', async () => {
    const other = (await get(b.cookie, '/api/staff/team')).json<{ id: string }[]>()[0]?.id ?? '';
    const own = (await get(a.cookie, '/api/staff/team')).json<{ id: string }[]>()[0]?.id ?? '';
    const insert = (userId: string, locationId: string) =>
      sqlstateOf(() =>
        withTenant(db, a.orgId, (tx) =>
          tx
            .insertInto('user_locations')
            .values({ org_id: a.orgId, user_id: userId, location_id: locationId })
            .execute(),
        ),
      );
    // 23503: foreign key violation. The composite key makes the reference tenant-safe.
    expect(await insert(other, a.dock)).toBe('23503');
    expect(await insert(own, b.dock)).toBe('23503');
  });

  it('cannot be read or written by another organization', async () => {
    const { userId } = await memberAt(a, 'staff', [a.dock]);
    const seen = await withTenant(db, b.orgId, (tx) =>
      tx.selectFrom('user_locations').select('user_id').where('user_id', '=', userId).execute(),
    );
    expect(seen).toEqual([]);
  });
});

describe('people with every location', () => {
  it('see every location’s visitors, as before: owners and unscoped staff', async () => {
    const staff = await memberAt(a, 'staff', null);
    for (const cookie of [a.cookie, staff.cookie]) {
      expect(await onSite(cookie)).toEqual(['Ana Visitor', 'Bo Visitor']);
      expect(await log(cookie)).toEqual(['Ana Visitor', 'Bo Visitor']);
      expect((await get(cookie, `/api/staff/visits/${a.ana}`)).statusCode).toBe(200);
    }
  });

  it('an owner always has every location, whatever is stored', async () => {
    const { userId } = await sessionOf(a.cookie);
    await withTenant(db, a.orgId, (tx) =>
      tx
        .insertInto('user_locations')
        .values({ org_id: a.orgId, user_id: userId, location_id: a.dock })
        .execute(),
    );
    expect(await onSite(a.cookie)).toEqual(['Ana Visitor', 'Bo Visitor']);
    const me = SessionInfo.parse((await get(a.cookie, '/api/me')).json());
    expect(me.user.locations).toBeNull();
    await withTenant(db, a.orgId, (tx) =>
      tx.deleteFrom('user_locations').where('user_id', '=', userId).execute(),
    );
  });
});

describe('a staff member given Dock B', () => {
  let scoped: { cookie: string; userId: string };
  beforeAll(async () => {
    scoped = await memberAt(a, 'staff', [a.dock]);
  });

  it('is told their locations', async () => {
    const me = SessionInfo.parse((await get(scoped.cookie, '/api/me')).json());
    expect(me.user.locations).toEqual({ names: ['Dock B'], includesFirst: false });
  });

  it('sees Dock B’s visitors on site and in the log, and nobody else’s', async () => {
    expect(await onSite(scoped.cookie)).toEqual(['Bo Visitor']);
    expect(await log(scoped.cookie)).toEqual(['Bo Visitor']);
  });

  it('gets "not found" for a visit at another location, and for its document', async () => {
    expect((await get(scoped.cookie, `/api/staff/visits/${a.bo}`)).statusCode).toBe(200);
    expect((await get(scoped.cookie, `/api/staff/visits/${a.ana}`)).statusCode).toBe(404);
    // Another organization's visit, too.
    expect((await get(scoped.cookie, `/api/staff/visits/${b.bo}`)).statusCode).toBe(404);
    const boDoc = await documentOf(a.cookie, a.bo);
    const anaDoc = await documentOf(a.cookie, a.ana);
    expect(boDoc && anaDoc).toBeTruthy();
    expect((await get(scoped.cookie, `/api/staff/documents/${boDoc}`)).statusCode).toBe(200);
    expect((await get(scoped.cookie, `/api/staff/documents/${anaDoc}`)).statusCode).toBe(404);
    // The owner still opens both.
    expect((await get(a.cookie, `/api/staff/documents/${anaDoc}`)).statusCode).toBe(200);
  });

  it('cannot sign out a visitor at another location', async () => {
    const res = await call(scoped.cookie, 'POST', `/api/staff/visits/${a.ana}/sign-out`);
    expect(res.statusCode).toBe(404);
    expect(await onSite(a.cookie)).toContain('Ana Visitor');
  });

  it('sees Dock B’s entry points and location alone', async () => {
    const points = EntryPointInfos.parse(
      (await get(scoped.cookie, '/api/staff/entry-points')).json(),
    );
    expect(new Set(points.map((p) => p.locationName))).toEqual(new Set(['Dock B']));
    const locations = (await get(scoped.cookie, '/api/locations')).json<{ name: string }[]>();
    expect(locations.map((l) => l.name)).toEqual(['Dock B']);
  });

  it('has no access to what is kept at the first location', async () => {
    for (const url of ['/api/staff/invites', '/api/staff/schedule']) {
      const res = await get(scoped.cookie, url);
      expect(res.statusCode, url).toBe(403);
      expect(res.json<{ error: { message: string } }>().error.message).toBe(FIRST_LOCATION_MESSAGE);
    }
  });

  it('cannot finish the whole site’s roll call; sees and marks Dock B’s people', async () => {
    const started = RollCall.parse(
      (await call(scoped.cookie, 'POST', '/api/staff/roll-calls', {})).json(),
    );
    expect(started.people.map((p) => p.visitorName)).toEqual(['Bo Visitor']);
    // The list itself is everyone on site, at every location (decision 0018).
    const whole = RollCall.parse((await get(a.cookie, '/api/staff/roll-calls/current')).json());
    expect(whole.id).toBe(started.id);
    expect(whole.people.map((p) => p.visitorName).sort()).toEqual(['Ana Visitor', 'Bo Visitor']);

    const mark = (visitId: string) =>
      call(scoped.cookie, 'POST', `/api/staff/roll-calls/${started.id}/marks`, {
        visitId,
        accounted: true,
      });
    expect((await mark(a.ana)).statusCode).toBe(404);
    expect((await mark(a.bo)).statusCode).toBe(200);
    const finish = await call(scoped.cookie, 'POST', `/api/staff/roll-calls/${started.id}/finish`);
    expect(finish.statusCode).toBe(403);
    expect(finish.json<{ error: { message: string } }>().error.message).toBe(
      EVERY_LOCATION_MESSAGE,
    );

    const history = RollCallSummaries.parse(
      (await get(scoped.cookie, '/api/staff/roll-calls')).json(),
    );
    expect(history.find((h) => h.id === started.id)).toMatchObject({ total: 1, accounted: 1 });
    const done = RollCall.parse(
      (await call(a.cookie, 'POST', `/api/staff/roll-calls/${started.id}/finish`)).json(),
    );
    expect(done.finishedAt).not.toBeNull();
    expect(done.people).toHaveLength(2);
  });
});

describe('an admin given Dock B', () => {
  let scoped: { cookie: string; userId: string };
  beforeAll(async () => {
    scoped = await memberAt(a, 'admin', [a.dock]);
  });

  it('exports Dock B’s visits and roll call people alone', async () => {
    const range = new URLSearchParams({ from: siteDay(-1), to: siteDay(1) }).toString();
    const csv = (await get(scoped.cookie, `/api/staff/exports/visits.csv?${range}`)).body;
    expect(csv).toContain('Bo');
    expect(csv).not.toContain('Ana');
    const owners = (await get(a.cookie, `/api/staff/exports/visits.csv?${range}`)).body;
    expect(owners).toContain('Ana');
    const calls = (await get(scoped.cookie, `/api/staff/exports/roll-calls.csv?${range}`)).body;
    expect(calls).not.toContain('Ana');
    const pdf = await get(scoped.cookie, `/api/staff/exports/visits.pdf?${range}`);
    expect(pdf.statusCode).toBe(200);
  });

  it('cannot add a document to a visit at another location', async () => {
    const res = await app.inject({
      method: 'POST',
      url: `/api/staff/visits/${a.ana}/documents/insurance?expiresOn=${siteDay(60)}`,
      headers: { ...fromOurSite, cookie: scoped.cookie, 'content-type': 'application/pdf' },
      payload: Buffer.from(PDF, 'base64'),
    });
    expect(res.statusCode).toBe(404);
  });

  it('sees Setup and the team, and every site-wide change is refused in plain words', async () => {
    expect((await get(scoped.cookie, '/api/staff/content')).statusCode).toBe(200);
    expect((await get(scoped.cookie, '/api/staff/team')).statusCode).toBe(200);
    const changes: [string, string, unknown][] = [
      ['PUT', '/api/staff/settings', { expiredDocuments: 'warn', retentionYears: 2 }],
      ['PUT', '/api/staff/branding', {}],
      ['POST', '/api/staff/hosts', { name: 'Kim' }],
      ['POST', '/api/staff/visitor-types', {}],
      [
        'POST',
        '/api/staff/team',
        { name: 'Lee', email: 'lee@example.com', role: 'staff', language: 'en' },
      ],
      ['POST', '/api/locations', { key: randomUUID(), name: 'Dock C', timezone: 'America/Denver' }],
      ['POST', '/api/staff/entry-points/kiosk', undefined],
      ['POST', '/api/staff/previous-records', {}],
    ];
    for (const [method, url, payload] of changes) {
      const res = await call(scoped.cookie, method, url, payload);
      expect(res.statusCode, `${method} ${url}`).toBe(403);
      expect(res.json<{ error: { message: string } }>().error.message).not.toMatch(/only/i);
    }
  });

  it('sets contractor certificate emails for Dock B alone; Plant 1 is not found', async () => {
    const settings = (await get(scoped.cookie, '/api/staff/contractor-emails')).json<{
      locations: { id: string; name: string }[];
    }>();
    expect(settings.locations.map((l) => l.name)).toEqual(['Dock B']);
    const set = (locationId: string) =>
      call(scoped.cookie, 'PUT', '/api/staff/contractor-emails', {
        locationId,
        contractorCertificateEmails: false,
      });
    expect((await set(a.dock)).statusCode).toBe(200);
    expect((await set(a.plant)).statusCode).toBe(404);
    const owners = (await get(a.cookie, '/api/staff/contractor-emails')).json<{
      locations: { name: string; contractorCertificateEmails: boolean }[];
    }>();
    expect(owners.locations).toEqual([
      expect.objectContaining({ name: 'Plant 1', contractorCertificateEmails: true }),
      expect.objectContaining({ name: 'Dock B', contractorCertificateEmails: false }),
    ]);
  });

  it('is not offered the site-wide share prompt, and may request a feature', async () => {
    expect((await get(scoped.cookie, '/api/staff/share-prompt')).json()).toEqual({ show: false });
    const sent = await call(scoped.cookie, 'POST', '/api/staff/feature-requests', {
      text: 'A per-location roll call, please.',
      page: '/app',
    });
    expect(sent.statusCode, sent.body).toBe(200);
  });

  it('cannot widen their own access, or change anyone’s locations', async () => {
    const own = await call(scoped.cookie, 'PUT', `/api/staff/team/${scoped.userId}`, {
      role: 'admin',
      locations: null,
    });
    expect(own.statusCode).toBe(403);
    const other = await memberAt(a, 'staff', [a.dock]);
    const widen = await call(scoped.cookie, 'PUT', `/api/staff/team/${other.userId}`, {
      role: 'staff',
      locations: [a.dock, a.plant],
    });
    expect(widen.statusCode).toBe(403);
    expect(await onSite(scoped.cookie)).toEqual(['Bo Visitor']);
  });
});

describe('setting locations', () => {
  it('an owner invites with locations, and they are saved and listed', async () => {
    const email = `dock-${randomUUID().slice(0, 8)}@example.com`;
    const res = await call(a.cookie, 'POST', '/api/staff/team', {
      name: 'Dee Dock',
      email,
      role: 'staff',
      language: 'en',
      locations: [a.dock],
    });
    expect(res.statusCode, res.body).toBe(200);
    const dee = Team.parse(res.json()).find((m) => m.email === email);
    expect(dee?.locations).toEqual([{ id: a.dock, name: 'Dock B' }]);
  });

  it('an unscoped admin can set them; clearing them returns someone to every location', async () => {
    const admin = await memberAt(a, 'admin', null);
    const staff = await memberAt(a, 'staff', null);
    const set = await call(admin.cookie, 'PUT', `/api/staff/team/${staff.userId}`, {
      role: 'staff',
      locations: [a.plant],
    });
    expect(set.statusCode, set.body).toBe(200);
    expect(await onSite(staff.cookie)).toEqual(['Ana Visitor']);
    const cleared = await call(admin.cookie, 'PUT', `/api/staff/team/${staff.userId}`, {
      role: 'staff',
      locations: null,
    });
    expect(cleared.statusCode).toBe(200);
    expect(await onSite(staff.cookie)).toEqual(['Ana Visitor', 'Bo Visitor']);
    const member = Team.parse(cleared.json()).find((m) => m.id === staff.userId);
    expect(member?.locations).toBeNull();
    // With the first location among theirs, what is kept there opens again.
    await call(admin.cookie, 'PUT', `/api/staff/team/${staff.userId}`, {
      role: 'staff',
      locations: [a.plant],
    });
    expect((await get(staff.cookie, '/api/staff/invites')).statusCode).toBe(200);
  });

  it('refuses locations for an owner, from another site, or none at all', async () => {
    const staff = await memberAt(a, 'staff', null);
    const put = (body: object) => call(a.cookie, 'PUT', `/api/staff/team/${staff.userId}`, body);
    expect((await put({ role: 'owner', locations: [a.dock] })).statusCode).toBe(400);
    expect((await put({ role: 'staff', locations: [b.dock] })).statusCode).toBe(400);
    expect((await put({ role: 'staff', locations: [] })).statusCode).toBe(400);
    // Made an owner: every location, whatever was stored before.
    await put({ role: 'staff', locations: [a.dock] });
    const owner = await put({ role: 'owner' });
    expect(Team.parse(owner.json()).find((m) => m.id === staff.userId)?.locations).toBeNull();
    expect(await onSite(staff.cookie)).toEqual(['Ana Visitor', 'Bo Visitor']);
  });
});

describe('a site with one location', () => {
  it('behaves as before: no locations can be set, and stored ones change nothing', async () => {
    const site = await signUpAndSignIn(app, 'Solo Foods');
    const { orgId } = await sessionOf(site.cookie);
    const visit = await contractorAt(site.entryToken, site.cookie, 'Cy');
    const staff = await staffMemberOf(db, site);
    const { userId } = await sessionOf(staff);
    const locations = (await get(site.cookie, '/api/locations')).json<{ id: string }[]>();
    const only = locations[0]?.id ?? '';
    const put = await call(site.cookie, 'PUT', `/api/staff/team/${userId}`, {
      role: 'staff',
      locations: [only],
    });
    expect(put.statusCode).toBe(400);
    await withTenant(db, orgId, (tx) =>
      tx
        .insertInto('user_locations')
        .values({ org_id: orgId, user_id: userId, location_id: only })
        .execute(),
    );
    expect(await onSite(staff)).toEqual(['Cy Visitor']);
    expect((await get(staff, `/api/staff/visits/${visit}`)).statusCode).toBe(200);
    expect(SessionInfo.parse((await get(staff, '/api/me')).json()).user.locations).toBeNull();
    const team = Team.parse((await get(site.cookie, '/api/staff/team')).json());
    expect(team.every((m) => m.locations === null)).toBe(true);
  });
});
