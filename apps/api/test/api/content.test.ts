// A site changing its own questions and agreements. The rule that matters most:
// new wording is a new revision, and nobody's existing signature changes.
import {
  SignInResponse,
  SiteContent,
  VisitDetail,
  VisitSummaries,
  type EntryConfig,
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

const send = (method: 'POST' | 'PUT', url: string, cookie: string, payload: object) =>
  app.inject({ method, url, payload, headers: { ...fromOurSite, cookie } });
const content = async (site: SignedUp) =>
  SiteContent.parse(
    (
      await app.inject({
        method: 'GET',
        url: '/api/staff/content',
        headers: { cookie: site.cookie },
      })
    ).json(),
  );
const entryConfig = async (site: SignedUp) =>
  (await app.inject({ method: 'GET', url: `/api/entry/${site.entryToken}` })).json<EntryConfig>();

async function visitorSignsIn(site: SignedUp, typeKey = 'contractor') {
  const res = await app.inject({
    method: 'POST',
    url: `/api/entry/${site.entryToken}/visits`,
    headers: fromOurSite,
    remoteAddress: nextIp(),
    payload: validSignIn(typeByKey(await entryConfig(site), typeKey), 'en'),
  });
  const body = SignInResponse.parse(res.json());
  if (body.outcome !== 'signed_in') throw new Error(`sign-in failed: ${res.body}`);
}

describe('roles', () => {
  it('only owners and admins can reach any route that declares roles', async () => {
    const site = await signUpAndSignIn(app);
    const staffCookie = await staffMemberOf(db, site);
    const restricted = app.routeTable.filter((r) => r.roles && r.method !== 'HEAD');
    expect(restricted.length).toBeGreaterThan(0);
    for (const r of restricted) {
      const url = r.url.replace(/:(\w+)/g, '00000000-0000-4000-8000-000000000000');
      const res = await app.inject({
        method: r.method as 'POST',
        url,
        headers: { ...fromOurSite, cookie: staffCookie },
        ...(r.method === 'GET' ? {} : { payload: {} }),
      });
      expect(res.statusCode, `${r.method} ${r.url}`).toBe(403);
    }
    // ...while the same staff member still sees who is on site.
    expect(
      (
        await app.inject({
          method: 'GET',
          url: '/api/staff/on-site',
          headers: { cookie: staffCookie },
        })
      ).statusCode,
    ).toBe(200);
  });
});

describe('agreement wording', () => {
  it('is changed by publishing a new revision; earlier signatures keep their words', async () => {
    const site = await signUpAndSignIn(app);
    await visitorSignsIn(site);
    const before = await content(site);
    const rules = before.agreements.find((a) => a.key === 'site_rules');
    if (!rules) throw new Error('no site rules');

    const revised = SiteContent.parse(
      (
        await send('POST', `/api/staff/agreements/${rules.id}/revisions`, site.cookie, {
          title: { en: rules.title.en },
          body: { en: 'Updated rules: wear a hard hat.' },
        })
      ).json(),
    );
    expect(revised.agreements.find((a) => a.id === rules.id)).toMatchObject({
      revision: 2,
      signatureCount: 1,
    });

    // New visitors are offered revision 2 (English only now)...
    const offered = typeByKey(await entryConfig(site), 'contractor').agreements.find(
      (a) => a.key === 'site_rules',
    );
    expect(offered?.body).toEqual({ en: 'Updated rules: wear a hard hat.' });

    // ...while the earlier visitor's record still says revision 1.
    const [visit] = VisitSummaries.parse(
      (
        await app.inject({
          method: 'GET',
          url: '/api/staff/visits',
          headers: { cookie: site.cookie },
        })
      ).json(),
    );
    const detail = VisitDetail.parse(
      (
        await app.inject({
          method: 'GET',
          url: `/api/staff/visits/${visit?.id ?? ''}`,
          headers: { cookie: site.cookie },
        })
      ).json(),
    );
    expect(detail.signatures.map((s) => s.revision)).toEqual([1]);
  });

  it('publishes nothing when the wording has not changed', async () => {
    const site = await signUpAndSignIn(app);
    const rules = (await content(site)).agreements.find((a) => a.key === 'site_rules');
    if (!rules) throw new Error('no site rules');
    const after = SiteContent.parse(
      (
        await send('POST', `/api/staff/agreements/${rules.id}/revisions`, site.cookie, {
          title: rules.title,
          body: rules.body,
        })
      ).json(),
    );
    expect(after.agreements.find((a) => a.id === rules.id)?.revision).toBe(1);
  });

  it('must give the title and wording in the same languages', async () => {
    const site = await signUpAndSignIn(app);
    const res = await send('POST', '/api/staff/agreements', site.cookie, {
      title: { en: 'Photo policy', es: 'Política de fotos' },
      body: { en: 'No photos.' },
      requireSignature: true,
    });
    expect(res.statusCode).toBe(400);
  });

  it('a retired agreement is no longer offered to anyone', async () => {
    const site = await signUpAndSignIn(app);
    const conf = (await content(site)).agreements.find((a) => a.key === 'confidentiality');
    if (!conf) throw new Error('no confidentiality agreement');
    await send('PUT', `/api/staff/agreements/${conf.id}`, site.cookie, {
      requireSignature: true,
      retired: true,
      // Settings carry the reuse rule too, so retiring never resets it (decision 0035).
      reuse: conf.reuse,
      reuseMonths: conf.reuseMonths,
    });
    const guest = typeByKey(await entryConfig(site), 'guest');
    expect(guest.agreements.map((a) => a.key)).toEqual(['site_rules']);
  });
});

describe('visitor types and questions', () => {
  it('a site adds its own question and a new agreement, and the next visitor sees both', async () => {
    const site = await signUpAndSignIn(app);
    const withAgreement = SiteContent.parse(
      (
        await send('POST', '/api/staff/agreements', site.cookie, {
          title: { en: 'Photo policy' },
          body: { en: 'No photos in production.' },
          requireSignature: true,
        })
      ).json(),
    );
    const photo = withAgreement.agreements.find((a) => a.title.en === 'Photo policy');
    const driver = withAgreement.visitorTypes.find((t) => t.key === 'driver');
    if (!photo || !driver) throw new Error('setup failed');
    expect(photo.key).toBe('photo_policy');

    const res = await send('PUT', `/api/staff/visitor-types/${driver.id}`, site.cookie, {
      name: { en: 'Truck driver', es: 'Conductor de camión' },
      active: true,
      questions: [
        ...driver.questions,
        { key: 'seal_number', type: 'text', label: { en: 'Seal number' }, required: true },
      ],
      agreementIds: [photo.id, ...driver.agreementIds],
    });
    expect(res.statusCode).toBe(200);

    const offered = typeByKey(await entryConfig(site), 'driver');
    expect(offered.name.en).toBe('Truck driver');
    expect(offered.questions.map((q) => q.key)).toContain('seal_number');
    expect(offered.agreements.map((a) => a.key)).toEqual(['photo_policy', 'site_rules']);
    await visitorSignsIn(site, 'driver');
  });

  it('refuses invalid questions, unknown agreements, and other sites’ types', async () => {
    const site = await signUpAndSignIn(app);
    const other = await signUpAndSignIn(app);
    const driver = (await content(site)).visitorTypes.find((t) => t.key === 'driver');
    if (!driver) throw new Error('no driver');
    const base = {
      name: driver.name,
      active: true,
      questions: driver.questions,
      agreementIds: driver.agreementIds,
    };
    const dupKeys = [...driver.questions, ...driver.questions];
    expect(
      (
        await send('PUT', `/api/staff/visitor-types/${driver.id}`, site.cookie, {
          ...base,
          questions: dupKeys,
        })
      ).statusCode,
    ).toBe(400);
    expect(
      (
        await send('PUT', `/api/staff/visitor-types/${driver.id}`, site.cookie, {
          ...base,
          agreementIds: ['00000000-0000-4000-8000-000000000000'],
        })
      ).statusCode,
    ).toBe(400);
    expect(
      (await send('PUT', `/api/staff/visitor-types/${driver.id}`, other.cookie, base)).statusCode,
    ).toBe(404);
  });

  it('a deactivated type disappears from the sign-in screen, and a new one appears', async () => {
    const site = await signUpAndSignIn(app);
    const guest = (await content(site)).visitorTypes.find((t) => t.key === 'guest');
    if (!guest) throw new Error('no guest');
    await send('PUT', `/api/staff/visitor-types/${guest.id}`, site.cookie, {
      name: guest.name,
      active: false,
      questions: guest.questions,
      agreementIds: guest.agreementIds,
    });
    await send('POST', '/api/staff/visitor-types', site.cookie, {
      name: { en: 'Auditor', es: 'Auditor' },
    });
    const keys = (await entryConfig(site)).visitorTypes.map((t) => t.key);
    expect(keys).not.toContain('guest');
    expect(keys).toContain('auditor');
  });

  it('records every change in the audit log with who made it', async () => {
    const site = await signUpAndSignIn(app);
    await send('POST', '/api/staff/visitor-types', site.cookie, { name: { en: 'Inspector' } });
    const token = site.cookie.split('=')[1] ?? '';
    const { sql } = await import('kysely');
    const { hashToken } = await import('../../src/domain/tokens.ts');
    const { withTenant } = await import('../../src/db/tenant.ts');
    const org = (
      await sql<{
        org_id: string;
        user_id: string;
      }>`SELECT org_id, user_id FROM app.resolve_session(${hashToken(token)})`.execute(db)
    ).rows[0];
    if (!org) throw new Error('no session');
    const entries = await withTenant(db, org.org_id, (tx) =>
      tx
        .selectFrom('audit_log')
        .select(['action', 'actor_id'])
        .where('action', '=', 'visitor_type.created')
        .execute(),
    );
    expect(entries).toEqual([{ action: 'visitor_type.created', actor_id: org.user_id }]);
  });
});
