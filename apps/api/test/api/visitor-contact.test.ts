// A visitor gives a way to be reached: an email or a phone (decision 0044), at a
// QR code on their own phone and at a kiosk tablet alike. Each one given must
// look right; the phone is kept as typed.
import { randomUUID } from 'node:crypto';
import { EntryConfig, ErrorResponse, SignInResponse, type Pack } from '@app/shared';
import type { FastifyInstance } from 'fastify';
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

const starter = loadPacks().get('starter') as Pack;
let db: Database;
let app: FastifyInstance;
let site: CreatedCustomer;
let kiosk: string;

beforeAll(async () => {
  db = runtimeDatabase();
  app = await buildServer({ db, logLevel: 'silent' });
  site = await createCustomer(db, {
    organizationName: 'Contact Co',
    locationName: 'Plant 1',
    timezone: 'America/Denver',
    pack: starter,
  });
  kiosk = `kiosk_${randomUUID().replace(/-/g, '')}`;
  await withTenant(db, site.orgId, (tx) =>
    tx
      .insertInto('entry_points')
      .values({
        org_id: site.orgId,
        location_id: site.locationId,
        kind: 'kiosk',
        label: 'Lobby tablet',
        token: kiosk,
        token_hash: hashToken(kiosk),
      })
      .execute(),
  );
});
afterAll(async () => {
  await app.close();
  await db.destroy();
});

let ip = 0;
const nextIp = () => `10.9.${Math.floor(++ip / 250)}.${ip % 250}`;

const ENTRY_POINTS = {
  'a QR code on their own phone': () => site.entryToken,
  'a kiosk tablet': () => kiosk,
} as const;

/** Signs in a guest with exactly these contact fields: nothing added. */
async function signIn(token: string, contact: { email?: string; phone?: string }) {
  const config = EntryConfig.parse(
    (
      await app.inject({ method: 'GET', url: `/api/entry/${token}`, remoteAddress: nextIp() })
    ).json(),
  );
  const request = validSignIn(typeByKey(config, 'guest'), 'en');
  request.person = { firstName: 'Ana', lastName: 'Ruiz', ...contact };
  return app.inject({
    method: 'POST',
    url: `/api/entry/${token}/visits`,
    headers: fromOurSite,
    payload: request,
    remoteAddress: nextIp(),
  });
}

/** The newest visit's contact details, as stored. */
const latestContact = () =>
  withTenant(db, site.orgId, (tx) =>
    tx
      .selectFrom('visits')
      .innerJoin('people', 'people.id', 'visits.person_id')
      .select(['people.email', 'people.phone'])
      .orderBy('visits.signed_in_at', 'desc')
      .limit(1)
      .executeTakeFirstOrThrow(),
  );

describe.each(Object.entries(ENTRY_POINTS))('at %s', (_where, token) => {
  it('refuses a visitor with neither an email nor a phone (400), blanks included', async () => {
    for (const contact of [{}, { email: '', phone: '' }, { email: '  ', phone: ' ' }]) {
      const res = await signIn(token(), contact);
      expect(res.statusCode, JSON.stringify(contact)).toBe(400);
      expect(ErrorResponse.parse(res.json()).error.message).toContain('email or phone is required');
    }
  });

  it('accepts a phone alone, kept as typed (trimmed)', async () => {
    const res = await signIn(token(), { phone: '  +1 (435) 851-0275 ' });
    expect(res.statusCode).toBe(200);
    const body = SignInResponse.parse(res.json());
    if (body.outcome !== 'signed_in') throw new Error(body.outcome);
    expect(await latestContact()).toEqual({ email: null, phone: '+1 (435) 851-0275' });
  });

  it('accepts an email alone', async () => {
    const res = await signIn(token(), { email: 'ana@example.com' });
    expect(res.statusCode).toBe(200);
    const body = SignInResponse.parse(res.json());
    if (body.outcome !== 'signed_in') throw new Error(body.outcome);
    expect(await latestContact()).toEqual({ email: 'ana@example.com', phone: null });
  });

  it('refuses a phone that is not one, even with a good email', async () => {
    for (const phone of ['12345', 'abc', '555-CALL-NOW', '1234567890123456']) {
      const res = await signIn(token(), { email: 'ana@example.com', phone });
      expect(res.statusCode, phone).toBe(400);
      expect(ErrorResponse.parse(res.json()).error.message).toContain('phone number is not valid');
    }
  });

  it('refuses an email that is not one, even with a good phone', async () => {
    const res = await signIn(token(), { email: 'a@b', phone: '435 851 0275' });
    expect(res.statusCode).toBe(400);
  });
});
