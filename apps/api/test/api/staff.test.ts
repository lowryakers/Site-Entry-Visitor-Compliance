import { SignInResponse, VisitDetail, VisitSummaries, type EntryConfig } from '@app/shared';
import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Database } from '../../src/db/database.ts';
import { buildServer } from '../../src/server.ts';
import { nextIp, signUpAndSignIn, type SignedUp } from '../support/accounts.ts';
import { runtimeDatabase } from '../support/db.ts';
import { fromOurSite } from '../support/http.ts';
import { closeOutbox } from '../support/outbox.ts';
import { first, typeByKey, validSignIn } from '../support/sign-in.ts';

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

async function visitorSignsIn(
  site: SignedUp,
  person = { firstName: 'Ana', lastName: 'Ruiz', company: 'Ruiz HVAC' },
) {
  const config = (
    await app.inject({ method: 'GET', url: `/api/entry/${site.entryToken}` })
  ).json<EntryConfig>();
  const request = validSignIn(typeByKey(config, 'contractor'), 'es', person);
  first(request.signatures).drawing = 'M10 20 L30 40';
  const res = await app.inject({
    method: 'POST',
    url: `/api/entry/${site.entryToken}/visits`,
    headers: fromOurSite,
    remoteAddress: nextIp(),
    payload: request,
  });
  const body = SignInResponse.parse(res.json());
  if (body.outcome !== 'signed_in') throw new Error('expected signed_in');
}

const get = (site: SignedUp, url: string) =>
  app.inject({ method: 'GET', url, headers: { cookie: site.cookie } });
const onSite = async (site: SignedUp) =>
  VisitSummaries.parse((await get(site, '/api/staff/on-site')).json());

describe('who is on site', () => {
  it('lists the site’s own visitors, and nobody else’s', async () => {
    const a = await signUpAndSignIn(app, 'Site A');
    const b = await signUpAndSignIn(app, 'Site B');
    await visitorSignsIn(a);
    const listA = await onSite(a);
    expect(listA.map((v) => [v.visitorName, v.company, v.visitorTypeName.en])).toEqual([
      ['Ana Ruiz', 'Ruiz HVAC', 'Contractor'],
    ]);
    expect(await onSite(b)).toEqual([]);
  });
});

describe('a visit in full', () => {
  it('shows what was asked, what was signed, in which language, with the hash of the words', async () => {
    const site = await signUpAndSignIn(app);
    await visitorSignsIn(site);
    const [visit] = await onSite(site);
    const detail = VisitDetail.parse(
      (await get(site, `/api/staff/visits/${visit?.id ?? ''}`)).json(),
    );
    expect(detail.language).toBe('es');
    expect(detail.answers.map((a) => a.key)).toEqual(['work_area', 'hot_work']);
    expect(detail.signatures).toHaveLength(1);
    expect(detail.signatures[0]).toMatchObject({
      language: 'es',
      method: 'drawn',
      drawing: 'M10 20 L30 40',
      revision: 1,
    });
    expect(detail.signatures[0]?.contentSha256).toMatch(/^[0-9a-f]{64}$/);
  });

  it('is not found for another site’s visit', async () => {
    const a = await signUpAndSignIn(app);
    const b = await signUpAndSignIn(app);
    await visitorSignsIn(a);
    const [visit] = await onSite(a);
    expect((await get(b, `/api/staff/visits/${visit?.id ?? ''}`)).statusCode).toBe(404);
    const res = await app.inject({
      method: 'POST',
      url: `/api/staff/visits/${visit?.id ?? ''}/sign-out`,
      headers: { ...fromOurSite, cookie: b.cookie },
    });
    expect(res.statusCode).toBe(404);
    expect(await onSite(a)).toHaveLength(1);
  });
});

describe('staff sign-out', () => {
  it('closes the visit as signed out by staff, says who, and is harmless twice', async () => {
    const site = await signUpAndSignIn(app);
    await visitorSignsIn(site);
    const [visit] = await onSite(site);
    const signOut = () =>
      app.inject({
        method: 'POST',
        url: `/api/staff/visits/${visit?.id ?? ''}/sign-out`,
        headers: { ...fromOurSite, cookie: site.cookie },
      });
    const first = VisitDetail.parse((await signOut()).json());
    expect(first).toMatchObject({ signedOutMethod: 'host', signedOutBy: 'Sam Lee' });
    const second = VisitDetail.parse((await signOut()).json());
    expect(second.signedOutAt).toBe(first.signedOutAt);
    expect(await onSite(site)).toEqual([]);
  });
});

describe('the visit log', () => {
  it('finds visits by name, email or company, and by date', async () => {
    const site = await signUpAndSignIn(app);
    await visitorSignsIn(site, { firstName: 'Ana', lastName: 'Ruiz', company: 'Ruiz HVAC' });
    await visitorSignsIn(site, { firstName: 'Bo', lastName: 'Chen', company: 'Chen Pest Control' });
    const search = async (query: string) =>
      VisitSummaries.parse((await get(site, `/api/staff/visits?${query}`)).json()).map(
        (v) => v.visitorName,
      );
    expect(await search('q=pest')).toEqual(['Bo Chen']);
    expect(await search('q=ruiz')).toEqual(['Ana Ruiz']);
    expect(await search('q=%25')).toEqual([]);
    expect(
      await search(`from=${encodeURIComponent(new Date(Date.now() + 60_000).toISOString())}`),
    ).toEqual([]);
  });
});

it('gives the site its QR link', async () => {
  const site = await signUpAndSignIn(app);
  const points = (await get(site, '/api/staff/entry-points')).json<{ url: string }[]>();
  expect(points[0]?.url).toBe(`http://localhost:5173/e/${site.entryToken}`);
});
