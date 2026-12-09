// The food plant pack sets its confidentiality agreement to "once, until the
// wording changes" (decision 0035): a returning visitor on their own phone
// signs it once, and still signs the food safety rules every visit.
import { randomUUID } from 'node:crypto';
import { LEGAL_VERSIONS } from '@app/shared/legal';
import { EntryConfig, ErrorResponse, SignInResponse, SiteContent } from '@app/shared';
import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, expect, it } from 'vitest';
import type { Database } from '../../src/db/database.ts';
import { buildServer } from '../../src/server.ts';
import { nextIp } from '../support/accounts.ts';
import { runtimeDatabase } from '../support/db.ts';
import { fromOurSite } from '../support/http.ts';
import { closeOutbox, latestLinkToken } from '../support/outbox.ts';
import { typeByKey, validSignIn } from '../support/sign-in.ts';

let db: Database;
let app: FastifyInstance;
beforeAll(async () => {
  db = runtimeDatabase();
  // Production: no draft packs. The food plant pack is offered as reviewed.
  app = await buildServer({ db, logLevel: 'silent' });
});
afterAll(async () => {
  await app.close();
  await db.destroy();
  await closeOutbox();
});

const post = (url: string, payload: object, cookie?: string) =>
  app.inject({
    method: 'POST',
    url,
    headers: { ...fromOurSite, ...(cookie ? { cookie } : {}) },
    remoteAddress: nextIp(),
    payload,
  });

/** A food plant site, full setup, signed up through the API as a customer would. */
async function foodPlant() {
  const email = `owner-${randomUUID().slice(0, 8)}@example.com`;
  const res = await post('/api/signup', {
    organizationName: 'Ruiz Foods',
    locationName: 'Plant 1',
    timezone: 'America/Denver',
    packId: 'food_plant',
    setup: 'full',
    name: 'Sam Lee',
    email,
    language: 'en',
    acceptedLegal: { terms: LEGAL_VERSIONS.terms, privacy: LEGAL_VERSIONS.privacy },
  });
  expect(res.statusCode).toBe(200);
  const consumed = await post('/api/auth/consume', { token: await latestLinkToken(email) });
  const cookie = ([consumed.headers['set-cookie']].flat()[0] ?? '').split(';')[0] ?? '';
  const points = await app.inject({
    method: 'GET',
    url: '/api/staff/entry-points',
    headers: { cookie },
  });
  const url = points.json<{ url: string | null }[]>()[0]?.url ?? '';
  return { cookie, entryToken: new URL(url).pathname.split('/').at(-1) ?? '' };
}

it('gives a new food plant site a confidentiality agreement signed once, and the rest every visit', async () => {
  const site = await foodPlant();
  const content = SiteContent.parse(
    (
      await app.inject({
        method: 'GET',
        url: '/api/staff/content',
        headers: { cookie: site.cookie },
      })
    ).json(),
  );
  const rules = Object.fromEntries(
    content.agreements.map((a) => [a.key, [a.reuse, a.reuseMonths] as const]),
  );
  expect(rules).toEqual({
    food_safety_rules: ['every_visit', null],
    contractor_rules: ['every_visit', null],
    driver_rules: ['every_visit', null],
    confidentiality: ['until_changed', null],
  });
});

it('lets a returning visitor skip confidentiality, and still asks for the food safety rules', async () => {
  const site = await foodPlant();
  const config = EntryConfig.parse(
    (await app.inject({ method: 'GET', url: `/api/entry/${site.entryToken}` })).json(),
  );
  const visitor = typeByKey(config, 'visitor');
  const person = {
    firstName: 'Ana',
    lastName: 'Ruiz',
    email: `ana-${randomUUID().slice(0, 8)}@example.com`,
  };
  const first = SignInResponse.parse(
    (await post(`/api/entry/${site.entryToken}/visits`, validSignIn(visitor, 'en', person))).json(),
  );
  if (first.outcome !== 'signed_in') throw new Error('not signed in');
  const token = first.returningToken ?? '';
  expect(token).not.toBe('');

  const safety = visitor.agreements.find((a) => a.key === 'food_safety_rules');
  const nda = visitor.agreements.find((a) => a.key === 'confidentiality');
  expect([safety?.reusable, nda?.reusable]).toEqual([false, true]);

  // Signing nothing: the food safety rules are still asked for, every visit.
  const nothing = { ...validSignIn(visitor, 'en', person), signatures: [], returningToken: token };
  const refused = await post(`/api/entry/${site.entryToken}/visits`, nothing);
  expect(refused.statusCode).toBe(400);
  expect(ErrorResponse.parse(refused.json()).error.message).toMatch(/^Please sign/);

  // Signing only the safety rules: confidentiality is covered by the first visit.
  const safetyOnly = validSignIn(visitor, 'en', person);
  safetyOnly.signatures = safetyOnly.signatures.filter((s) => s.revisionId === safety?.revisionId);
  safetyOnly.returningToken = token;
  const second = SignInResponse.parse(
    (await post(`/api/entry/${site.entryToken}/visits`, safetyOnly)).json(),
  );
  if (second.outcome !== 'signed_in') throw new Error('not signed in');
  expect(second.covered.map((c) => c.revisionId)).toEqual([nda?.revisionId]);
});
