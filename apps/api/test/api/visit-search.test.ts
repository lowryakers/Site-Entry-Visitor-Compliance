// The visit log's search and its fixed views (decision 0076).
import {
  EntryConfig,
  RefusedSignIns,
  SignInResponse,
  VisitSummaries,
  type SignInRequest,
  type VisitSummary,
} from '@app/shared';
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

const PDF = Buffer.from('%PDF-1.4\n% a certificate\n').toString('base64');
const day = (offset: number) =>
  new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Denver' }).format(
    new Date(Date.now() + offset * 86_400_000),
  );

const config = async (site: SignedUp) =>
  EntryConfig.parse(
    (await app.inject({ method: 'GET', url: `/api/entry/${site.entryToken}` })).json(),
  );

async function signIn(
  site: SignedUp,
  type: 'contractor' | 'guest',
  person: SignInRequest['person'],
  extra: Partial<SignInRequest> = {},
) {
  const request = validSignIn(typeByKey(await config(site), type), 'en', person);
  const res = await app.inject({
    method: 'POST',
    url: `/api/entry/${site.entryToken}/visits`,
    headers: fromOurSite,
    remoteAddress: nextIp(),
    payload: { ...request, ...extra, answers: { ...request.answers, ...extra.answers } },
  });
  return SignInResponse.parse(res.json()).outcome;
}

const get = (site: SignedUp | { cookie: string }, url: string) =>
  app.inject({ method: 'GET', url, headers: { cookie: site.cookie } });
const log = async (site: SignedUp, query = '') =>
  VisitSummaries.parse((await get(site, `/api/staff/visits?${query}`)).json());
const names = (visits: { visitorName: string }[]) => visits.map((v) => v.visitorName).sort();
const search = async (site: SignedUp, q: string) =>
  names(await log(site, `q=${encodeURIComponent(q)}`));

describe('search', () => {
  it('finds a name, company or host anywhere in it, ignoring case and accents', async () => {
    const site = await signUpAndSignIn(app);
    const host = (await config(site)).site.hosts[0];
    expect(host?.name).toBe('Sam Lee');
    expect(
      await signIn(
        site,
        'contractor',
        { firstName: 'Ana', lastName: 'López', company: 'Río Grande Welding' },
        { documents: [] },
      ),
    ).toBe('signed_in');
    expect(
      await signIn(
        site,
        'guest',
        { firstName: 'Bo', lastName: 'Chen', company: 'Chen Pest Control' },
        { hostId: host?.id ?? '' },
      ),
    ).toBe('signed_in');

    // "Ana Lopez" from part of her last name, typed any way, and from her company.
    for (const q of ['lop', 'LOPEZ', 'lópez', 'ana l', 'rio gr', 'GRANDE weld'])
      expect(await search(site, q), q).toEqual(['Ana López']);
    // The host they came to see.
    expect(await search(site, 'sam')).toEqual(['Bo Chen']);
    expect(await search(site, 'lee')).toEqual(['Bo Chen']);
    // Both match something.
    expect(await search(site, 'n')).toEqual(['Ana López', 'Bo Chen']);
    // The search's own wildcards are text to find, not patterns.
    for (const q of ['%', '_', 'a_a', 'l%z', '\\']) expect(await search(site, q), q).toEqual([]);
  });

  it('never finds another site’s visitors or refusals', async () => {
    const a = await signUpAndSignIn(app, 'Site A');
    const b = await signUpAndSignIn(app, 'Site B');
    const ana = { firstName: 'Ana', lastName: 'Lopez', company: 'Rio Welding' };
    expect(await signIn(b, 'guest', ana)).toBe('signed_in');
    expect(await signIn(b, 'guest', ana, { answers: { illness: 'yes' } })).toBe('blocked');
    expect(await search(a, 'lop')).toEqual([]);
    expect(await search(a, 'rio')).toEqual([]);
    expect(await log(a, 'show=on_site')).toEqual([]);
    expect(await refused(a, 'q=lop')).toEqual([]);
    expect(await refused(a)).toEqual([]);
    // And the site it belongs to does find them.
    expect(await search(b, 'lop')).toEqual(['Ana Lopez']);
    expect(names(await refused(b, 'q=lop'))).toEqual(['Ana Lopez']);
  });
});

const refused = async (site: SignedUp | { cookie: string }, query = '') =>
  RefusedSignIns.parse((await get(site, `/api/staff/refusals?${query}`)).json());

describe('fixed views', () => {
  /** What a view must hold, said once, in terms of what staff already see on each visit. */
  const RULES: Record<'documents' | 'on_site', (v: VisitSummary) => boolean> = {
    documents: (v) => v.documents.some((d) => d.status !== 'current'),
    on_site: (v) => v.signedOutAt === null,
  };

  it('each holds exactly the visits its rule picks out of the whole log', async () => {
    const site = await signUpAndSignIn(app);
    const contractor = (lastName: string, documents: SignInRequest['documents']) =>
      signIn(site, 'contractor', { firstName: 'C', lastName }, { documents });
    expect(
      await Promise.all([
        contractor('Current', [{ kind: 'insurance', expiresOn: day(200), data: PDF }]),
        contractor('Expired', [{ kind: 'insurance', expiresOn: day(-1), data: PDF }]),
        contractor('Missing', []),
        contractor('LateCurrent', []),
        contractor('LateExpiredThenCurrent', [
          { kind: 'insurance', expiresOn: day(-5), data: PDF },
        ]),
        signIn(site, 'guest', { firstName: 'G', lastName: 'NoDocuments' }),
        signIn(site, 'guest', { firstName: 'G', lastName: 'Left' }),
      ]),
    ).toEqual(Array(7).fill('signed_in'));
    const all = await log(site);
    const id = (name: string) => all.find((v) => v.visitorName === name)?.id ?? '';
    // A file staff added later counts (decision 0045).
    for (const name of ['C LateCurrent', 'C LateExpiredThenCurrent']) {
      const late = await app.inject({
        method: 'POST',
        url: `/api/staff/visits/${id(name)}/documents/insurance?expiresOn=${day(100)}`,
        headers: { ...fromOurSite, cookie: site.cookie, 'content-type': 'application/pdf' },
        payload: Buffer.from(PDF, 'base64'),
      });
      expect(late.statusCode).toBe(200);
    }
    for (const name of ['G Left', 'C Expired']) {
      const out = await app.inject({
        method: 'POST',
        url: `/api/staff/visits/${id(name)}/sign-out`,
        headers: { ...fromOurSite, cookie: site.cookie },
      });
      expect(out.statusCode).toBe(200);
    }

    const everything = await log(site);
    for (const [show, rule] of Object.entries(RULES)) {
      const expected = names(everything.filter(rule));
      // A view that held everything or nothing would prove little.
      expect(expected.length, show).toBeGreaterThan(0);
      expect(expected.length, show).toBeLessThan(everything.length);
      expect(names(await log(site, `show=${show}`)), show).toEqual(expected);
      // A view and a search together: both apply.
      expect(names(await log(site, `show=${show}&q=late`)), show).toEqual(
        expected.filter((n) => n.includes('Late')),
      );
    }
    expect(names(await log(site, 'show=documents'))).toEqual(['C Expired', 'C Missing']);
  });

  it('a limit counts the visits in the view and no others', async () => {
    const site = await signUpAndSignIn(app);
    expect(await signIn(site, 'contractor', { firstName: 'C', lastName: 'Missing' }, {})).toBe(
      'signed_in',
    );
    expect(await signIn(site, 'guest', { firstName: 'G', lastName: 'Later' })).toBe('signed_in');
    expect(names(await log(site, 'show=documents&limit=1'))).toEqual(['C Missing']);
  });

  it('refusals: who and when, never why, for any staff member', async () => {
    const site = await signUpAndSignIn(app);
    // Stopped by a screening question.
    expect(
      await signIn(
        site,
        'guest',
        { firstName: 'Ana', lastName: 'López', email: 'ana@rio.test' },
        {
          answers: { illness: 'yes' },
        },
      ),
    ).toBe('blocked');
    // Stopped for a missing certificate.
    const settings = await app.inject({
      method: 'PUT',
      url: '/api/staff/settings',
      headers: { ...fromOurSite, cookie: site.cookie },
      payload: { expiredDocuments: 'block', retentionYears: 2 },
    });
    expect(settings.statusCode).toBe(200);
    expect(
      await signIn(site, 'contractor', { firstName: 'Bo', lastName: 'Chen' }, { documents: [] }),
    ).toBe('blocked');

    const res = await get(site, '/api/staff/refusals');
    const list = RefusedSignIns.parse(res.json());
    expect(list.map((r) => [r.visitorName, r.visitorTypeName.en])).toEqual([
      ['Bo Chen', 'Contractor'],
      ['Ana López', 'Guest'],
    ]);
    // Nothing says which question, what answer, or which document.
    for (const telling of ['illness', 'yes', 'insurance', 'question', 'documents', 'ana@rio'])
      expect(res.body, telling).not.toContain(telling);
    // Refusals are not visits.
    expect(await log(site)).toEqual([]);
    // Searched like the log, by name or email.
    expect(names(await refused(site, 'q=lopez'))).toEqual(['Ana López']);
    expect(names(await refused(site, 'q=RIO.TEST'))).toEqual(['Ana López']);
    expect(await refused(site, 'q=%25')).toEqual([]);
    // Any staff member, like the log.
    const staff = { cookie: await staffMemberOf(db, site) };
    expect(names(await refused(staff))).toEqual(['Ana López', 'Bo Chen']);
    expect((await app.inject({ method: 'GET', url: '/api/staff/refusals' })).statusCode).toBe(401);
  });
});
