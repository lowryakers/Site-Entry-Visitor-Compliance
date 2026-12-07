import { RollCall, RollCallSummaries, SignInResponse, type EntryConfig } from '@app/shared';
import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Database } from '../../src/db/database.ts';
import { buildServer } from '../../src/server.ts';
import { nextIp, signUpAndSignIn, staffMemberOf, type SignedUp } from '../support/accounts.ts';
import { runtimeDatabase } from '../support/db.ts';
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
