// A site at its daily upload limit (#53): the visitor goes on without the file,
// the visit is flagged for staff, and a missing-document block never stops them
// for it (decision 0048). The claim is checked against the real count.
import { EntryConfig, SignInResponse, VisitSummaries, type SignInRequest } from '@app/shared';
import type { FastifyInstance } from 'fastify';
import { sql } from 'kysely';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Database } from '../../src/db/database.ts';
import { withTenant } from '../../src/db/tenant.ts';
import { hashToken } from '../../src/domain/tokens.ts';
import { buildServer } from '../../src/server.ts';
import { nextIp, signUpAndSignIn, type SignedUp } from '../support/accounts.ts';
import { runtimeDatabase } from '../support/db.ts';
import { fromOurSite } from '../support/http.ts';
import { closeOutbox } from '../support/outbox.ts';
import { typeByKey, validSignIn } from '../support/sign-in.ts';

let db: Database;
let capped: FastifyInstance;
beforeAll(async () => {
  db = runtimeDatabase();
  capped = await buildServer({
    db,
    logLevel: 'silent',
    allowDraftPacks: true,
    documentsMaxPerDay: 2,
  });
});
afterAll(async () => {
  await capped.close();
  await db.destroy();
  await closeOutbox();
});

const PDF = Buffer.from('%PDF-1.4\n% a certificate\n').toString('base64');
const day = (offset: number) =>
  new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Denver' }).format(
    new Date(Date.now() + offset * 86_400_000),
  );
const upload = [{ kind: 'insurance' as const, expiresOn: day(200), data: PDF }];

const orgOf = async (site: SignedUp) => {
  const token = site.cookie.split('=')[1] ?? '';
  const r = await sql<{ org_id: string }>`
    SELECT org_id FROM app.resolve_session(${hashToken(token)})`.execute(db);
  const orgId = r.rows[0]?.org_id;
  if (!orgId) throw new Error('no session');
  return orgId;
};

async function contractor(
  site: SignedUp,
  firstName: string,
  extra: Pick<SignInRequest, 'documents' | 'uploadsRefused'>,
) {
  const config = EntryConfig.parse(
    (await capped.inject({ method: 'GET', url: `/api/entry/${site.entryToken}` })).json(),
  );
  return capped.inject({
    method: 'POST',
    url: `/api/entry/${site.entryToken}/visits`,
    headers: fromOurSite,
    remoteAddress: nextIp(),
    payload: {
      ...validSignIn(typeByKey(config, 'contractor'), 'en', { firstName, lastName: 'Diaz' }),
      ...extra,
    },
  });
}

/** Fills the site's two uploads for today. */
async function fill(site: SignedUp) {
  for (const name of ['Uno', 'Dos'])
    expect((await contractor(site, name, { documents: upload })).statusCode).toBe(200);
  const third = await contractor(site, 'Tres', { documents: upload });
  expect(third.statusCode).toBe(429);
}

const block = (site: SignedUp) =>
  capped.inject({
    method: 'PUT',
    url: '/api/staff/settings',
    headers: { ...fromOurSite, cookie: site.cookie },
    payload: { expiredDocuments: 'block', retentionYears: 2 },
  });

const onSite = async (site: SignedUp) =>
  VisitSummaries.parse(
    (
      await capped.inject({
        method: 'GET',
        url: '/api/staff/on-site',
        headers: { cookie: site.cookie },
      })
    ).json(),
  );

const refusedOf = async (site: SignedUp, firstName: string) =>
  withTenant(db, await orgOf(site), (tx) =>
    tx
      .selectFrom('visits as v')
      .innerJoin('people as p', 'p.id', 'v.person_id')
      .select('v.uploads_refused')
      .where('p.first_name', '=', firstName)
      .orderBy('v.signed_in_at', 'desc')
      .executeTakeFirstOrThrow(),
  );

describe('upload cap: continue without it', () => {
  it('past the cap, going on without the file signs in and flags the visit for staff', async () => {
    const site = await signUpAndSignIn(capped);
    await fill(site);
    const res = await contractor(site, 'Tres', { documents: [], uploadsRefused: ['insurance'] });
    expect(res.statusCode).toBe(200);
    expect(SignInResponse.parse(res.json()).outcome).toBe('signed_in');
    expect((await refusedOf(site, 'Tres')).uploads_refused).toEqual(['insurance']);

    const tres = (await onSite(site)).find((v) => v.visitorName === 'Tres Diaz');
    expect(tres?.documents).toEqual([
      expect.objectContaining({ kind: 'insurance', status: 'missing', notStored: true }),
    ]);
    // The others are not flagged that way.
    const uno = (await onSite(site)).find((v) => v.visitorName === 'Uno Diaz');
    expect(uno?.documents[0]?.notStored).toBe(false);

    const audit = await withTenant(db, await orgOf(site), (tx) =>
      tx
        .selectFrom('audit_log')
        .select('data')
        .where('action', '=', 'visit.signed_in')
        .orderBy('occurred_at', 'desc')
        .executeTakeFirstOrThrow(),
    );
    expect(audit.data).toMatchObject({ uploadsRefused: ['insurance'] });
  });

  it('a refused upload never blocks, even where the site blocks missing documents', async () => {
    const site = await signUpAndSignIn(capped);
    expect((await block(site)).statusCode).toBe(200);
    await fill(site);
    const goesOn = SignInResponse.parse(
      (await contractor(site, 'Tres', { documents: [], uploadsRefused: ['insurance'] })).json(),
    );
    expect(goesOn.outcome).toBe('signed_in');
    // Without the claim, a missing document still blocks as the site chose.
    const without = SignInResponse.parse(
      (await contractor(site, 'Cuatro', { documents: [] })).json(),
    );
    expect(without.outcome).toBe('blocked');
  });

  it('the claim is ignored while the site is under its limit', async () => {
    const site = await signUpAndSignIn(capped);
    // Not full: nothing refused is recorded, and the site's block still applies.
    const warned = await contractor(site, 'Uno', { documents: [], uploadsRefused: ['insurance'] });
    expect(SignInResponse.parse(warned.json()).outcome).toBe('signed_in');
    expect((await refusedOf(site, 'Uno')).uploads_refused).toEqual([]);
    expect((await block(site)).statusCode).toBe(200);
    const blocked = await contractor(site, 'Dos', { documents: [], uploadsRefused: ['insurance'] });
    expect(SignInResponse.parse(blocked.json()).outcome).toBe('blocked');
  });
});
