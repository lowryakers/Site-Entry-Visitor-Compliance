import { EntryConfig, SignInResponse, VisitSummaries, type SignInRequest } from '@app/shared';
import type { FastifyInstance } from 'fastify';
import { sql } from 'kysely';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Database } from '../../src/db/database.ts';
import { buildServer } from '../../src/server.ts';
import { nextIp, signUpAndSignIn, staffMemberOf, type SignedUp } from '../support/accounts.ts';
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

const PDF = Buffer.from('%PDF-1.4\n% a certificate\n').toString('base64');
const day = (offset: number) =>
  new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Denver' }).format(
    new Date(Date.now() + offset * 86_400_000),
  );

async function config(site: SignedUp) {
  return EntryConfig.parse(
    (await app.inject({ method: 'GET', url: `/api/entry/${site.entryToken}` })).json(),
  );
}

async function contractorSignsIn(
  site: SignedUp,
  documents: SignInRequest['documents'],
  person = { firstName: 'Rosa', lastName: 'Diaz' },
) {
  const request = validSignIn(typeByKey(await config(site), 'contractor'), 'en', person);
  return app.inject({
    method: 'POST',
    url: `/api/entry/${site.entryToken}/visits`,
    headers: fromOurSite,
    remoteAddress: nextIp(),
    payload: { ...request, documents },
  });
}

const signedIn = (res: { json: () => unknown }) => {
  const body = SignInResponse.parse(res.json());
  if (body.outcome !== 'signed_in') throw new Error(`expected signed_in, got ${body.outcome}`);
  return body;
};

const onSite = async (site: { cookie: string }) =>
  VisitSummaries.parse(
    (
      await app.inject({
        method: 'GET',
        url: '/api/staff/on-site',
        headers: { cookie: site.cookie },
      })
    ).json(),
  );

const setPolicy = (site: SignedUp, expiredDocuments: 'warn' | 'block', cookie = site.cookie) =>
  app.inject({
    method: 'PUT',
    url: '/api/staff/settings',
    headers: { ...fromOurSite, cookie },
    payload: { expiredDocuments, retentionYears: 2 },
  });

describe('a visitor type that asks for insurance', () => {
  it('says so to the phone, with the site’s policy', async () => {
    const site = await signUpAndSignIn(app);
    const c = await config(site);
    expect(typeByKey(c, 'contractor').documents).toEqual(['insurance']);
    expect(typeByKey(c, 'driver').documents).toEqual([]);
    expect(c.site.expiredDocuments).toBe('warn');
  });

  it('stores an upload, shows it to staff as current, and lets the same phone offer it again', async () => {
    const site = await signUpAndSignIn(app);
    const first = signedIn(
      await contractorSignsIn(site, [{ kind: 'insurance', expiresOn: day(200), data: PDF }]),
    );
    expect(first.documents).toMatchObject([{ kind: 'insurance', expiresOn: day(200) }]);
    expect(first.documents[0]?.token).toMatch(/^[A-Za-z0-9_-]{16,64}$/);
    const [visit] = await onSite(site);
    expect(visit?.documents).toMatchObject([
      { kind: 'insurance', status: 'current', expiresOn: day(200) },
    ]);
    expect(visit?.documents[0]?.documentId).toMatch(/^[0-9a-f-]{36}$/);

    // Staff open the file: as uploaded, and never able to run script.
    const file = await app.inject({
      method: 'GET',
      url: `/api/staff/documents/${visit?.documents[0]?.documentId ?? ''}`,
      headers: { cookie: site.cookie },
    });
    expect(file.statusCode).toBe(200);
    expect(file.headers['content-type']).toBe('application/pdf');
    expect(file.headers['content-security-policy']).toContain('sandbox');
    expect(file.rawPayload.toString('base64')).toBe(PDF);

    // The phone checks what it has on file, then signs in with it: no upload.
    const token = first.documents[0]?.token ?? '';
    const onFile = await app.inject({
      method: 'GET',
      url: `/api/entry/${site.entryToken}/documents/${token}`,
    });
    expect(onFile.json()).toEqual({ kind: 'insurance', expiresOn: day(200) });
    const again = signedIn(await contractorSignsIn(site, [{ kind: 'insurance', token }]));
    expect(again.documents).toEqual([]);
    const [latest] = await onSite(site);
    expect(latest?.documents[0]).toMatchObject({
      status: 'current',
      documentId: visit?.documents[0]?.documentId,
    });
  });
});

describe('an expired or missing document, by default', () => {
  it('lets the visitor in and flags the visit for staff', async () => {
    const site = await signUpAndSignIn(app);
    signedIn(
      await contractorSignsIn(site, [{ kind: 'insurance', expiresOn: day(-1), data: PDF }], {
        firstName: 'Old',
        lastName: 'Policy',
      }),
    );
    signedIn(await contractorSignsIn(site, [], { firstName: 'No', lastName: 'Paper' }));
    const visits = await onSite(site);
    const status = Object.fromEntries(
      visits.map((v) => [v.visitorName, v.documents.map((d) => d.status)]),
    );
    expect(status).toEqual({ 'Old Policy': ['expired'], 'No Paper': ['missing'] });
  });

  it('counts a document expiring today as current, at the site’s own date', async () => {
    const site = await signUpAndSignIn(app);
    signedIn(await contractorSignsIn(site, [{ kind: 'insurance', expiresOn: day(0), data: PDF }]));
    expect((await onSite(site))[0]?.documents[0]?.status).toBe('current');
  });
});

describe('a site that blocks on documents', () => {
  it('stops sign-in when the document is missing or expired, and records the refusal', async () => {
    const site = await signUpAndSignIn(app);
    expect((await setPolicy(site, 'block')).statusCode).toBe(200);
    for (const documents of [[], [{ kind: 'insurance' as const, expiresOn: day(-3), data: PDF }]]) {
      const body = SignInResponse.parse((await contractorSignsIn(site, documents)).json());
      expect(body.outcome).toBe('blocked');
    }
    expect(await onSite(site)).toEqual([]);
    // A current one still gets in.
    signedIn(await contractorSignsIn(site, [{ kind: 'insurance', expiresOn: day(30), data: PDF }]));
  });

  it('is a choice for owners and admins only', async () => {
    const site = await signUpAndSignIn(app);
    const staff = await staffMemberOf(db, site);
    expect((await setPolicy(site, 'block', staff)).statusCode).toBe(403);
  });
});

describe('what is refused', () => {
  it('anything but a photo or a PDF, whatever it claims to be', async () => {
    const site = await signUpAndSignIn(app);
    for (const content of [
      '<svg onload="alert(1)"></svg>',
      '<html><script></script></html>',
      'MZ',
    ]) {
      const res = await contractorSignsIn(site, [
        { kind: 'insurance', expiresOn: day(30), data: Buffer.from(content).toString('base64') },
      ]);
      expect(res.statusCode).toBe(400);
    }
  });

  it('a document for a visitor type that does not ask for one', async () => {
    const site = await signUpAndSignIn(app);
    const request = validSignIn(typeByKey(await config(site), 'driver'), 'en');
    const res = await app.inject({
      method: 'POST',
      url: `/api/entry/${site.entryToken}/visits`,
      headers: fromOurSite,
      remoteAddress: nextIp(),
      payload: { ...request, documents: [{ kind: 'insurance', expiresOn: day(30), data: PDF }] },
    });
    expect(res.statusCode).toBe(400);
  });

  it('another site’s document, by token or by id', async () => {
    const a = await signUpAndSignIn(app);
    const b = await signUpAndSignIn(app);
    const uploaded = signedIn(
      await contractorSignsIn(a, [{ kind: 'insurance', expiresOn: day(30), data: PDF }]),
    );
    const token = uploaded.documents[0]?.token ?? '';
    expect(
      (await app.inject({ method: 'GET', url: `/api/entry/${b.entryToken}/documents/${token}` }))
        .statusCode,
    ).toBe(404);
    expect((await contractorSignsIn(b, [{ kind: 'insurance', token }])).statusCode).toBe(400);
    const id = (await onSite(a))[0]?.documents[0]?.documentId ?? '';
    expect(
      (
        await app.inject({
          method: 'GET',
          url: `/api/staff/documents/${id}`,
          headers: { cookie: b.cookie },
        })
      ).statusCode,
    ).toBe(404);
  });
});

describe('reminders before a document expires', () => {
  const remind = async () =>
    (await sql<{ n: number }>`SELECT app.queue_document_reminders(14) AS n`.execute(db)).rows[0]
      ?.n ?? 0;

  it('emails the site’s owner once about a certificate expiring within two weeks', async () => {
    const site = await signUpAndSignIn(app, 'Reminder Foods');
    signedIn(
      await contractorSignsIn(site, [{ kind: 'insurance', expiresOn: day(5), data: PDF }], {
        firstName: 'Soon',
        lastName: 'Expiring',
      }),
    );
    signedIn(
      await contractorSignsIn(site, [{ kind: 'insurance', expiresOn: day(90), data: PDF }], {
        firstName: 'Long',
        lastName: 'Valid',
      }),
    );
    await remind();
    const reminders = (await emailsTo(site.email)).filter(
      (e) => e.template === 'documents_expiring',
    );
    expect(reminders).toHaveLength(1);
    expect(reminders[0]?.data).toEqual({
      organizationName: 'Reminder Foods',
      documents: [{ name: 'Soon Expiring', company: null, expiresOn: day(5) }],
    });

    // Once only.
    await remind();
    expect(
      (await emailsTo(site.email)).filter((e) => e.template === 'documents_expiring'),
    ).toHaveLength(1);
  });

  it('says nothing once the person has given a newer certificate', async () => {
    const site = await signUpAndSignIn(app);
    const person = { firstName: 'Re', lastName: 'Newed' };
    signedIn(
      await contractorSignsIn(site, [{ kind: 'insurance', expiresOn: day(3), data: PDF }], person),
    );
    signedIn(
      await contractorSignsIn(
        site,
        [{ kind: 'insurance', expiresOn: day(365), data: PDF }],
        person,
      ),
    );
    await remind();
    expect((await emailsTo(site.email)).filter((e) => e.template === 'documents_expiring')).toEqual(
      [],
    );
  });
});

describe('the retention setting', () => {
  it('takes 1 to 7 years and nothing else', async () => {
    const site = await signUpAndSignIn(app);
    const put = (retentionYears: number) =>
      app.inject({
        method: 'PUT',
        url: '/api/staff/settings',
        headers: { ...fromOurSite, cookie: site.cookie },
        payload: { expiredDocuments: 'warn', retentionYears },
      });
    expect((await put(7)).statusCode).toBe(200);
    expect((await put(0)).statusCode).toBe(400);
    expect((await put(8)).statusCode).toBe(400);
    const content = (
      await app.inject({
        method: 'GET',
        url: '/api/staff/content',
        headers: { cookie: site.cookie },
      })
    ).json<{ settings: { retentionYears: number } }>();
    expect(content.settings.retentionYears).toBe(7);
  });
});
