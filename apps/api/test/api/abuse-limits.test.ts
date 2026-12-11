// Abuse limits from the Dec 11 audit: sign-in links per address, sign-ups per
// hour, no web addresses in names that go into emails, only our own links in
// emails, and a daily cap on documents uploaded through a site's QR code.
import { randomUUID } from 'node:crypto';
import { EntryConfig, LinkSent, SignInResponse, type SignInRequest } from '@app/shared';
import { LEGAL_VERSIONS } from '@app/shared/legal';
import type { FastifyInstance, LightMyRequestResponse } from 'fastify';
import { sql } from 'kysely';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Database } from '../../src/db/database.ts';
import { withTenant } from '../../src/db/tenant.ts';
import { hashToken } from '../../src/domain/tokens.ts';
import { textToHtml } from '../../src/email/html.ts';
import { buildServer } from '../../src/server.ts';
import { nextIp, signUpAndSignIn, type SignedUp } from '../support/accounts.ts';
import { runtimeDatabase } from '../support/db.ts';
import { fromOurSite } from '../support/http.ts';
import { closeOutbox, emailsTo } from '../support/outbox.ts';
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

const post = async (
  server: FastifyInstance,
  url: string,
  payload: object,
): Promise<LightMyRequestResponse> =>
  server.inject({ method: 'POST', url, headers: fromOurSite, remoteAddress: nextIp(), payload });

const signUpBody = (overrides: Record<string, unknown> = {}) => ({
  organizationName: 'Acme Foods',
  locationName: 'Plant 1',
  timezone: 'America/Denver',
  packId: 'starter',
  setup: 'full',
  name: 'Sam Lee',
  email: `owner-${randomUUID().slice(0, 8)}@example.com`,
  language: 'en',
  acceptedLegal: { terms: LEGAL_VERSIONS.terms, privacy: LEGAL_VERSIONS.privacy },
  ...overrides,
});

const orgOf = async (site: SignedUp) => {
  const token = site.cookie.split('=')[1] ?? '';
  const r = await sql<{
    org_id: string;
  }>`SELECT org_id FROM app.resolve_session(${hashToken(token)})`.execute(db);
  const orgId = r.rows[0]?.org_id;
  if (!orgId) throw new Error('no session');
  return orgId;
};

/** Organizations this address can sign in to: zero means sign-up created nothing. */
const accountsFor = async (email: string) =>
  (
    await sql<{
      n: number;
    }>`SELECT count(*)::int AS n FROM app.find_login_accounts(${email})`.execute(db)
  ).rows[0]?.n ?? 0;

describe('sign-in links per address', () => {
  it('the 4th login request within 15 minutes answers { sent: true } and queues nothing; another address still gets its email', async () => {
    const site = await signUpAndSignIn(app);
    // A coworker with no links yet, so the count starts at zero.
    const email = `coworker-${randomUUID().slice(0, 8)}@example.com`;
    const orgId = await orgOf(site);
    await withTenant(db, orgId, (tx) =>
      tx
        .insertInto('users')
        .values({ org_id: orgId, email, name: 'Pat Lee', role: 'staff' })
        .execute(),
    );
    for (let i = 1; i <= 3; i++) {
      const res = await post(app, '/api/auth/login', { email, language: 'en' });
      expect(LinkSent.parse(res.json())).toEqual({ sent: true });
      expect(await emailsTo(email)).toHaveLength(i);
    }
    const fourth = await post(app, '/api/auth/login', { email, language: 'en' });
    expect(fourth.statusCode).toBe(200);
    expect(LinkSent.parse(fourth.json())).toEqual({ sent: true });
    expect(await emailsTo(email)).toHaveLength(3);

    const other = await signUpAndSignIn(app);
    const before = (await emailsTo(other.email)).length;
    await post(app, '/api/auth/login', { email: other.email, language: 'en' });
    expect(await emailsTo(other.email)).toHaveLength(before + 1);
  });
});

describe('sign-ups per hour, all together', () => {
  it('sign-up number SIGNUP_MAX_PER_HOUR + 1 within the hour answers 429 and creates no organization', async () => {
    const capped = await buildServer({
      db,
      logLevel: 'silent',
      allowDraftPacks: true,
      signupMaxPerHour: 2,
    });
    for (let i = 0; i < 2; i++)
      expect((await post(capped, '/api/signup', signUpBody())).statusCode).toBe(200);
    const third = signUpBody();
    const res = await post(capped, '/api/signup', third);
    expect(res.statusCode).toBe(429);
    expect(res.json()).toMatchObject({ error: { code: 'rate_limited' } });
    expect(await accountsFor(third.email)).toBe(0);
    expect(await emailsTo(third.email)).toEqual([]);
    await capped.close();
  });
});

describe('names that go into emails carry no web address', () => {
  it('organizationName "Visit https://evil.example" and name "www.evil.example" are refused (400)', async () => {
    for (const overrides of [
      { organizationName: 'Visit https://evil.example' },
      { name: 'www.evil.example' },
      { locationName: 'evil.example/login' },
    ]) {
      const body = signUpBody(overrides);
      const res = await post(app, '/api/signup', body);
      expect(res.statusCode, JSON.stringify(overrides)).toBe(400);
      expect(res.body).toContain("Names can't contain web addresses.");
      expect(await accountsFor(body.email)).toBe(0);
    }
  });

  it('plain names with accents still pass', async () => {
    const body = signUpBody({
      organizationName: 'Panadería Núñez S.A. de C.V.',
      locationName: 'Planta Querétaro',
      name: 'José Ñúñez-Pérez',
    });
    expect((await post(app, '/api/signup', body)).statusCode).toBe(200);
  });

  it('a team invite name with a web address is refused (400)', async () => {
    const site = await signUpAndSignIn(app);
    const res = await app.inject({
      method: 'POST',
      url: '/api/staff/team',
      headers: { ...fromOurSite, cookie: site.cookie },
      payload: {
        name: 'Click https://evil.example',
        email: `x-${randomUUID().slice(0, 8)}@example.com`,
        role: 'staff',
        language: 'en',
      },
    });
    expect(res.statusCode).toBe(400);
  });

  it('a role field in the sign-up body is still refused (400)', async () => {
    const body = signUpBody({ role: 'owner' });
    expect((await post(app, '/api/signup', body)).statusCode).toBe(400);
    expect(await accountsFor(body.email)).toBe(0);
  });
});

describe('links in emails: only ours', () => {
  const PUBLIC_URL = 'https://app.entrisa.com';
  it('https://evil.example in a paragraph produces no <a> tag', () => {
    const html = textToHtml('Your site name is Visit https://evil.example now', PUBLIC_URL);
    expect(html).not.toMatch(/<a [^>]*evil\.example/);
    expect(html).toContain('https://evil.example');
  });
  it('the app’s /auth/ link still becomes the button', () => {
    const html = textToHtml(`Hi\n\n${PUBLIC_URL}/auth/abc123`, PUBLIC_URL);
    expect(html).toContain('<table');
    expect(html).toContain(`href="${PUBLIC_URL}/auth/abc123"`);
  });
  it('https://entrisa.com/support still becomes a link', () => {
    const html = textToHtml('Help: https://entrisa.com/support', PUBLIC_URL);
    expect(html).toContain('<a href="https://entrisa.com/support"');
  });
});

describe('documents uploaded through a site’s QR code, a day', () => {
  const PDF = Buffer.from('%PDF-1.4\n% a certificate\n').toString('base64');
  const day = (offset: number) =>
    new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Denver' }).format(
      new Date(Date.now() + offset * 86_400_000),
    );
  let capped: FastifyInstance;
  beforeAll(async () => {
    capped = await buildServer({
      db,
      logLevel: 'silent',
      allowDraftPacks: true,
      documentsMaxPerDay: 2,
    });
  });
  afterAll(async () => capped.close());

  const contractorSignsIn = async (
    site: SignedUp,
    documents: SignInRequest['documents'],
    firstName: string,
  ) => {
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
        documents,
      },
    });
  };
  const storedDocuments = async (site: SignedUp) =>
    withTenant(db, await orgOf(site), async (tx) =>
      Number(
        (
          await tx
            .selectFrom('documents')
            .select((e) => e.fn.countAll<string>().as('n'))
            .executeTakeFirstOrThrow()
        ).n,
      ),
    );
  const upload = [{ kind: 'insurance' as const, expiresOn: day(200), data: PDF }];

  it('with DOCUMENTS_MAX_PER_DAY=2, the 3rd new upload of the day answers 429 too_many_uploads and stores nothing', async () => {
    const site = await signUpAndSignIn(capped);
    expect((await contractorSignsIn(site, upload, 'Uno')).statusCode).toBe(200);
    expect((await contractorSignsIn(site, upload, 'Dos')).statusCode).toBe(200);
    expect(await storedDocuments(site)).toBe(2);
    const third = await contractorSignsIn(site, upload, 'Tres');
    expect(third.statusCode).toBe(429);
    expect(third.json()).toMatchObject({ error: { code: 'too_many_uploads' } });
    expect(await storedDocuments(site)).toBe(2);
  });

  it('a sign-in that reuses a saved document by token still works past the cap', async () => {
    const site = await signUpAndSignIn(capped);
    const first = SignInResponse.parse((await contractorSignsIn(site, upload, 'Uno')).json());
    if (first.outcome !== 'signed_in') throw new Error('expected signed_in');
    const token = first.documents[0]?.token ?? '';
    expect((await contractorSignsIn(site, upload, 'Dos')).statusCode).toBe(200);
    // Full for the day: a new upload is refused, the saved one by token is not.
    expect((await contractorSignsIn(site, upload, 'Tres')).statusCode).toBe(429);
    const reused = await contractorSignsIn(site, [{ kind: 'insurance', token }], 'Uno');
    expect(reused.statusCode).toBe(200);
    expect(await storedDocuments(site)).toBe(2);
  });

  it('another customer’s uploads do not count, and staff adding a late file are never capped', async () => {
    const full = await signUpAndSignIn(capped);
    await contractorSignsIn(full, upload, 'Uno');
    await contractorSignsIn(full, upload, 'Dos');
    const other = await signUpAndSignIn(capped);
    expect((await contractorSignsIn(other, upload, 'Uno')).statusCode).toBe(200);

    // The full site's owner attaches a certificate a visitor sent later.
    const withoutRes = await contractorSignsIn(full, [], 'Late');
    expect(withoutRes.statusCode).toBe(200);
    const log = (
      await capped.inject({
        method: 'GET',
        url: '/api/staff/visits',
        headers: { cookie: full.cookie },
      })
    ).json<{ id: string; visitorName: string }[]>();
    const visitId = log.find((v) => v.visitorName === 'Late Diaz')?.id ?? '';
    const late = await capped.inject({
      method: 'POST',
      url: `/api/staff/visits/${visitId}/documents/insurance?expiresOn=${day(200)}`,
      headers: { ...fromOurSite, cookie: full.cookie, 'content-type': 'application/pdf' },
      payload: Buffer.from(PDF, 'base64'),
    });
    expect(late.statusCode).toBe(200);
  });
});
