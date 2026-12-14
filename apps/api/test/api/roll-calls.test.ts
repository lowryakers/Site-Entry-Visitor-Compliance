import { RollCall, RollCallSummaries, SignInResponse, type EntryConfig } from '@app/shared';
import { randomUUID } from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import { sql } from 'kysely';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Database } from '../../src/db/database.ts';
import { hashToken } from '../../src/domain/tokens.ts';
import { buildServer } from '../../src/server.ts';
import { nextIp, signUpAndSignIn, staffMemberOf, type SignedUp } from '../support/accounts.ts';
import { adminClient, runtimeDatabase } from '../support/db.ts';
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

async function arrives(site: SignedUp, firstName: string) {
  const config = (
    await app.inject({ method: 'GET', url: `/api/entry/${site.entryToken}` })
  ).json<EntryConfig>();
  const res = await app.inject({
    method: 'POST',
    url: `/api/entry/${site.entryToken}/visits`,
    headers: fromOurSite,
    remoteAddress: nextIp(),
    payload: validSignIn(typeByKey(config, 'driver'), 'en', { firstName, lastName: 'Ruiz' }),
  });
  if (SignInResponse.parse(res.json()).outcome !== 'signed_in') throw new Error('not signed in');
}

const call = async (cookie: string, method: 'GET' | 'POST', url: string, payload?: object) => {
  const res = await app.inject({
    method,
    url,
    headers: { ...fromOurSite, cookie },
    ...(payload ? { payload } : {}),
  });
  return res;
};
const rollCall = async (cookie: string, method: 'GET' | 'POST', url: string, payload?: object) =>
  RollCall.parse((await call(cookie, method, url, payload)).json());

describe('an evacuation roll call', () => {
  it('lists everyone on site, is shared by every phone, and keeps the record', async () => {
    const site = await signUpAndSignIn(app, 'Muster Foods');
    await arrives(site, 'Ana');
    await arrives(site, 'Bo');
    const warden = await staffMemberOf(db, site);

    // Any staff member can start it; a second phone joins the same one.
    const started = await rollCall(warden, 'POST', '/api/staff/roll-calls');
    expect(started.people.map((p) => p.visitorName)).toEqual(['Ana Ruiz', 'Bo Ruiz']);
    const joined = await rollCall(site.cookie, 'POST', '/api/staff/roll-calls');
    expect(joined.id).toBe(started.id);

    // Someone arriving after it started is not on this list.
    await arrives(site, 'Late');
    const [ana, bo] = started.people;
    const marks = `/api/staff/roll-calls/${started.id}/marks`;
    await rollCall(warden, 'POST', marks, { visitId: ana?.visitId, accounted: true });
    // A phone resending after losing signal changes nothing: the first mark stands.
    const again = await rollCall(site.cookie, 'POST', marks, {
      visitId: ana?.visitId,
      accounted: true,
    });
    expect(again.people[0]).toMatchObject({ accountedBy: 'Pat Staff' });
    expect(again.people).toHaveLength(2);

    // A mistaken tap is undone.
    await rollCall(warden, 'POST', marks, { visitId: bo?.visitId, accounted: true });
    const undone = await rollCall(warden, 'POST', marks, {
      visitId: bo?.visitId,
      accounted: false,
    });
    expect(undone.people[1]?.accountedAt).toBeNull();

    const finished = await rollCall(
      site.cookie,
      'POST',
      `/api/staff/roll-calls/${started.id}/finish`,
    );
    expect(finished.finishedBy).toBe('Sam Lee');
    expect(
      (await call(warden, 'POST', marks, { visitId: bo?.visitId, accounted: true })).statusCode,
    ).toBe(409);

    const history = RollCallSummaries.parse(
      (await call(site.cookie, 'GET', '/api/staff/roll-calls')).json(),
    );
    expect(history[0]).toMatchObject({
      id: started.id,
      total: 2,
      accounted: 1,
      startedBy: 'Pat Staff',
    });
    expect((await call(site.cookie, 'GET', '/api/staff/roll-calls/current')).json()).toBeNull();
  });

  it('belongs to one site', async () => {
    const a = await signUpAndSignIn(app);
    const b = await signUpAndSignIn(app);
    await arrives(a, 'Ana');
    const started = await rollCall(a.cookie, 'POST', '/api/staff/roll-calls');
    expect((await call(b.cookie, 'GET', `/api/staff/roll-calls/${started.id}`)).statusCode).toBe(
      404,
    );
    expect(
      (
        await call(b.cookie, 'POST', `/api/staff/roll-calls/${started.id}/marks`, {
          visitId: started.people[0]?.visitId,
          accounted: true,
        })
      ).statusCode,
    ).toBe(404);
    expect((await call(b.cookie, 'GET', '/api/staff/roll-calls/current')).json()).toBeNull();
  });
});

// Decision 0071: a phone with no signal starts the roll call itself, with its
// own id and start time, and sends it when signal returns.
const orgOf = async (site: SignedUp) => {
  const token = site.cookie.split('=')[1] ?? '';
  const { rows } = await sql<{
    org_id: string;
  }>`SELECT org_id FROM app.resolve_session(${hashToken(token)})`.execute(db);
  if (!rows[0]) throw new Error('no session');
  return rows[0].org_id;
};
const minutesAgo = (n: number) => new Date(Date.now() - n * 60_000);

/** Moves a visit's times, as if it had signed in (and out) earlier (set-up only, triggers off). */
async function visitTimes(site: SignedUp, firstName: string, inAt: Date, outAt?: Date) {
  const admin = await adminClient();
  try {
    await admin.query('SET session_replication_role = replica');
    await admin.query(
      `UPDATE visits SET signed_in_at = $3, signed_out_at = $4,
         signed_out_method = CASE WHEN $4::timestamptz IS NULL THEN NULL ELSE 'host' END
       WHERE org_id = $1 AND person_id IN (SELECT id FROM people WHERE org_id = $1 AND first_name = $2)`,
      [await orgOf(site), firstName, inAt, outAt ?? null],
    );
  } finally {
    await admin.end();
  }
}

describe('a roll call started with no signal', () => {
  it('lists who was signed in at its start time, and is one roll call however often it is sent', async () => {
    const site = await signUpAndSignIn(app);
    for (const name of ['Ana', 'Bo', 'Cy', 'Di']) await arrives(site, name);
    await visitTimes(site, 'Ana', minutesAgo(60)); // in before, still here
    await visitTimes(site, 'Bo', minutesAgo(60), minutesAgo(5)); // here then, left since
    await visitTimes(site, 'Cy', minutesAgo(60), minutesAgo(20)); // left before
    // Di signed in just now, on another phone: after the start.
    const id = randomUUID();
    const startedAt = minutesAgo(10).toISOString();
    const first = await rollCall(site.cookie, 'POST', '/api/staff/roll-calls', { id, startedAt });
    expect(first.id).toBe(id);
    expect(first.startedAt).toBe(startedAt);
    expect(first.people.map((p) => p.visitorName)).toEqual(['Ana Ruiz', 'Bo Ruiz']);

    // The answer was lost and the phone sends it again: the same roll call.
    const again = await rollCall(site.cookie, 'POST', '/api/staff/roll-calls', {
      id,
      startedAt,
    });
    expect(again).toEqual(first);
    const history = RollCallSummaries.parse(
      (await call(site.cookie, 'GET', '/api/staff/roll-calls')).json(),
    );
    expect(history.map((h) => h.id)).toEqual([id]);
  });

  it('refuses a start time in the future or more than 12 hours ago', async () => {
    const site = await signUpAndSignIn(app);
    const start = (startedAt: Date) =>
      call(site.cookie, 'POST', '/api/staff/roll-calls', {
        id: randomUUID(),
        startedAt: startedAt.toISOString(),
      });
    expect((await start(minutesAgo(-3))).statusCode).toBe(400);
    expect((await start(minutesAgo(12 * 60 + 1))).statusCode).toBe(400);
    // A phone clock a minute ahead: started now, never after it finishes.
    const ahead = await start(minutesAgo(-1));
    expect(ahead.statusCode).toBe(200);
    expect(Date.parse(RollCall.parse(ahead.json()).startedAt)).toBeLessThanOrEqual(Date.now());
    // A start time without the phone's id is refused: it could not be sent twice safely.
    expect(
      (
        await call(site.cookie, 'POST', '/api/staff/roll-calls', {
          startedAt: new Date().toISOString(),
        })
      ).statusCode,
    ).toBe(400);
  });

  it('joins a roll call another warden started later into its own, with their marks', async () => {
    const site = await signUpAndSignIn(app);
    await arrives(site, 'Ana');
    await arrives(site, 'Bo');
    await arrives(site, 'Eve');
    await visitTimes(site, 'Ana', minutesAgo(60));
    await visitTimes(site, 'Bo', minutesAgo(60));
    await visitTimes(site, 'Eve', minutesAgo(8)); // in after the offline start, before the online one
    const warden = await staffMemberOf(db, site);

    // Online, a second warden starts one and marks Bo.
    const online = await rollCall(warden, 'POST', '/api/staff/roll-calls', { id: randomUUID() });
    const bo = online.people.find((p) => p.visitorName === 'Bo Ruiz');
    await rollCall(warden, 'POST', `/api/staff/roll-calls/${online.id}/marks`, {
      visitId: bo?.visitId,
      accounted: true,
    });

    // The first warden's phone comes back: it started ten minutes ago.
    const id = randomUUID();
    const joined = await rollCall(site.cookie, 'POST', '/api/staff/roll-calls', {
      id,
      startedAt: minutesAgo(10).toISOString(),
    });
    expect(joined.id).toBe(id);
    expect(joined.startedBy).toBe('Sam Lee');
    // Eve was already on the second warden's list: she stays on it.
    expect(joined.people.map((p) => [p.visitorName, p.accountedBy])).toEqual([
      ['Ana Ruiz', null],
      ['Bo Ruiz', 'Pat Staff'],
      ['Eve Ruiz', null],
    ]);

    // The second phone still holds its own id: it reaches the joined roll call.
    expect((await rollCall(warden, 'GET', `/api/staff/roll-calls/${online.id}`)).id).toBe(id);
    const ana = joined.people[0]?.visitId;
    const marked = await rollCall(warden, 'POST', `/api/staff/roll-calls/${online.id}/marks`, {
      visitId: ana,
      accounted: true,
    });
    expect(marked.id).toBe(id);
    expect((await rollCall(warden, 'GET', '/api/staff/roll-calls/current')).id).toBe(id);
    // A resend of the second warden's start lands there too.
    expect((await rollCall(warden, 'POST', '/api/staff/roll-calls', { id: online.id })).id).toBe(
      id,
    );

    const finished = await rollCall(warden, 'POST', `/api/staff/roll-calls/${online.id}/finish`);
    expect(finished).toMatchObject({ id, finishedBy: 'Pat Staff' });
    const history = RollCallSummaries.parse(
      (await call(site.cookie, 'GET', '/api/staff/roll-calls')).json(),
    );
    expect(history).toEqual([
      expect.objectContaining({ id, total: 3, accounted: 2, startedBy: 'Sam Lee' }),
    ]);
  });

  it('joins a later start into the roll call already running, keeping the list a phone had', async () => {
    const site = await signUpAndSignIn(app);
    for (const name of ['Ana', 'Bo', 'Cy']) await arrives(site, name);
    await visitTimes(site, 'Ana', minutesAgo(60));
    await visitTimes(site, 'Bo', minutesAgo(9.5)); // between the two starts
    // Cy signed in just now, after both.
    const warden = await staffMemberOf(db, site);
    const first = await rollCall(site.cookie, 'POST', '/api/staff/roll-calls', {
      id: randomUUID(),
      startedAt: minutesAgo(10).toISOString(),
    });
    expect(first.people.map((p) => p.visitorName)).toEqual(['Ana Ruiz']);

    // A phone with no signal started at 9 minutes ago, from a list with Bo on
    // it: it joins the first, and Bo stays on the warden's screen.
    const second = await rollCall(warden, 'POST', '/api/staff/roll-calls', {
      id: randomUUID(),
      startedAt: minutesAgo(9).toISOString(),
    });
    expect(second.id).toBe(first.id);
    expect(second.startedAt).toBe(first.startedAt);
    expect(second.people.map((p) => p.visitorName)).toEqual(['Ana Ruiz', 'Bo Ruiz']);

    // A phone with signal joining adds nobody: it had no list of its own.
    const online = await rollCall(warden, 'POST', '/api/staff/roll-calls', { id: randomUUID() });
    expect(online.id).toBe(first.id);
    expect(online.people.map((p) => p.visitorName)).toEqual(['Ana Ruiz', 'Bo Ruiz']);
  });

  it('refuses an id another site already used', async () => {
    const a = await signUpAndSignIn(app);
    const b = await signUpAndSignIn(app);
    const id = randomUUID();
    await rollCall(a.cookie, 'POST', '/api/staff/roll-calls', { id });
    const res = await call(b.cookie, 'POST', '/api/staff/roll-calls', { id });
    expect(res.statusCode).toBe(409);
    expect((await call(b.cookie, 'GET', '/api/staff/roll-calls/current')).json()).toBeNull();
  });
});
