// A visitor's pass link ends 24 hours after its visit signs out, by any
// method (decision 0130), and then answers exactly as a pass that never
// existed: on every route under the pass, the same status, body and headers.
import { randomBytes } from 'node:crypto';
import { EntryConfig, ErrorResponse, SignInResponse, VisitPass, type Pack } from '@app/shared';
import type { FastifyInstance, LightMyRequestResponse } from 'fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Database } from '../../src/db/database.ts';
import { withTenant } from '../../src/db/tenant.ts';
import { createCustomer, type CreatedCustomer } from '../../src/domain/setup.ts';
import { hashToken } from '../../src/domain/tokens.ts';
import { loadPacks } from '../../src/packs/catalog.ts';
import { buildServer } from '../../src/server.ts';
import { runtimeDatabase } from '../support/db.ts';
import { fromOurSite } from '../support/http.ts';
import { typeByKey, validSignIn } from '../support/sign-in.ts';

const HOUR = 3_600_000;
// Made-up details, each distinct enough to search a response or a page for.
const person = { firstName: 'Quillon', lastName: 'Varga', company: 'Zephyr Rigging' };
const HOST = 'Marisol Okafor';

let db: Database;
let app: FastifyInstance;
/** The server's clock, moved by each test (never slept on). */
let clock = new Date();

beforeAll(async () => {
  db = runtimeDatabase();
  app = await buildServer({ db, logLevel: 'silent', now: () => clock });
});
afterAll(async () => {
  await app.close();
  await db.destroy();
});

// Each request from its own address, so no rate limit or its headers couple them.
let ip = 0;
const nextIp = () => `10.130.${Math.floor(++ip / 250)}.${ip % 250}`;

const newCustomer = () =>
  createCustomer(db, {
    organizationName: 'Pass End Foods',
    locationName: 'Plant 1',
    timezone: 'America/Denver',
    pack: loadPacks().get('starter') as Pack,
  });

async function signedIn(c: CreatedCustomer): Promise<string> {
  const config = EntryConfig.parse(
    (
      await app.inject({
        method: 'GET',
        url: `/api/entry/${c.entryToken}`,
        remoteAddress: nextIp(),
      })
    ).json(),
  );
  const request = { ...validSignIn(typeByKey(config, 'driver'), 'en', person), hostName: HOST };
  const res = await app.inject({
    method: 'POST',
    url: `/api/entry/${c.entryToken}/visits`,
    headers: fromOurSite,
    payload: request,
    remoteAddress: nextIp(),
  });
  const body = SignInResponse.parse(res.json());
  if (body.outcome !== 'signed_in') throw new Error('expected signed_in');
  return body.passToken;
}

/** Closes the visit as staff, the end of the day or a newer sign-in would, at `at`. */
const closeAs = (
  c: CreatedCustomer,
  passToken: string,
  method: 'self' | 'host' | 'auto' | 'replaced',
  at: Date,
) =>
  withTenant(db, c.orgId, (tx) =>
    tx
      .updateTable('visits')
      .set({ signed_out_at: at, signed_out_method: method })
      .where('pass_token_hash', '=', hashToken(passToken))
      .execute(),
  );

const get = (c: CreatedCustomer, passToken: string) =>
  app.inject({
    method: 'GET',
    url: `/api/entry/${c.entryToken}/passes/${passToken}`,
    remoteAddress: nextIp(),
  });

/** Every route under a pass, as a visitor's phone calls it. */
const routes = {
  get: (c: CreatedCustomer, pass: string) => get(c, pass),
  signOut: (c: CreatedCustomer, pass: string) =>
    app.inject({
      method: 'POST',
      url: `/api/entry/${c.entryToken}/passes/${pass}/sign-out`,
      headers: fromOurSite,
      remoteAddress: nextIp(),
    }),
  offlineSignOut: (c: CreatedCustomer, pass: string) =>
    app.inject({
      method: 'POST',
      url: `/api/entry/${c.entryToken}/passes/${pass}/offline-sign-out`,
      headers: fromOurSite,
      payload: {
        recordedAt: new Date(clock.getTime() - 60_000).toISOString(),
        sentAt: clock.toISOString(),
      },
      remoteAddress: nextIp(),
    }),
  uploadRetry: (c: CreatedCustomer, pass: string) =>
    app.inject({
      method: 'POST',
      url: `/api/entry/${c.entryToken}/passes/${pass}/uploads/retry`,
      headers: fromOurSite,
      payload: { uploadId: '00000000-0000-4000-8000-000000000000' },
      remoteAddress: nextIp(),
    }),
};

/** The parts of a response that may differ between two identical answers: its date and id. */
function comparable(res: LightMyRequestResponse) {
  const headers = { ...res.headers };
  delete headers.date;
  delete headers['x-request-id'];
  const body = res.json<{ error?: { id?: string } }>();
  if (body.error) delete body.error.id;
  return { status: res.statusCode, headers, body };
}

function expectNoPersonalDetails(res: LightMyRequestResponse) {
  for (const detail of [person.firstName, person.lastName, person.company, HOST, 'Plant 1'])
    expect(res.body).not.toContain(detail);
}

describe('a pass link after sign-out (decision 0130)', () => {
  it('still shows the visit one hour after sign-out', async () => {
    const c = await newCustomer();
    const pass = await signedIn(c);
    const out = new Date();
    await closeAs(c, pass, 'self', out);
    clock = new Date(out.getTime() + HOUR);
    const res = await get(c, pass);
    expect(res.statusCode).toBe(200);
    const shown = VisitPass.parse(res.json());
    expect(shown.visitorName).toBe(`${person.firstName} ${person.lastName}`);
    expect(shown.company).toBe(person.company);
    expect(shown.hostName).toBe(HOST);
    expect(shown.signedOutAt).toBe(out.toISOString());
  });

  it('gives 410 and no personal details 24 hours and 1 minute after any sign-out', async () => {
    const c = await newCustomer();
    for (const method of ['self', 'host', 'auto', 'replaced'] as const) {
      const pass = await signedIn(c);
      const out = new Date();
      await closeAs(c, pass, method, out);
      clock = new Date(out.getTime() + 24 * HOUR - 60_000);
      expect((await get(c, pass)).statusCode, `${method}, a minute before`).toBe(200);
      clock = new Date(out.getTime() + 24 * HOUR + 60_000);
      for (const [name, call] of Object.entries(routes)) {
        const res = await call(c, pass);
        expect(res.statusCode, `${method} ${name}`).toBe(410);
        expect(ErrorResponse.parse(res.json()).error.code).toBe('pass_ended');
        expectNoPersonalDetails(res);
      }
    }
  });

  it('keeps working while the visit has not signed out, however long ago it began', async () => {
    const c = await newCustomer();
    const pass = await signedIn(c);
    clock = new Date(Date.now() + 400 * 24 * HOUR);
    const res = await get(c, pass);
    expect(res.statusCode).toBe(200);
    expect(VisitPass.parse(res.json()).signedOutAt).toBeNull();
  });

  it('answers an ended pass and an unknown one the same on every route', async () => {
    const c = await newCustomer();
    const pass = await signedIn(c);
    const out = new Date();
    await closeAs(c, pass, 'self', out);
    clock = new Date(out.getTime() + 24 * HOUR + 60_000);
    const unknown = randomBytes(24).toString('base64url');
    for (const [name, call] of Object.entries(routes)) {
      const ended = comparable(await call(c, pass));
      const never = comparable(await call(c, unknown));
      expect(ended.status, name).toBe(410);
      expect(ended, name).toEqual(never);
    }
  });

  it('leaves the visit record as it was', async () => {
    const c = await newCustomer();
    const pass = await signedIn(c);
    const out = new Date();
    await closeAs(c, pass, 'host', out);
    clock = new Date(out.getTime() + 48 * HOUR);
    await routes.signOut(c, pass);
    await routes.offlineSignOut(c, pass);
    const rows = await withTenant(db, c.orgId, (tx) =>
      tx.selectFrom('visits').select(['signed_out_at', 'signed_out_method']).execute(),
    );
    expect(rows).toEqual([{ signed_out_at: out, signed_out_method: 'host' }]);
  });
});
