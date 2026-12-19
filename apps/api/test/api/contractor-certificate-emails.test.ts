// Contractor certificate emails (decision 0099): who gets one, once; the
// upload link; the opt-out; the location's setting; and two sites kept apart.
// The job reads every site at once, so this file has a database of its own.
import {
  ContractorEmailSettings,
  EntryConfig,
  SignInResponse,
  type Language,
  type SignInRequest,
} from '@app/shared';
import type { FastifyInstance } from 'fastify';
import type pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Database } from '../../src/db/database.ts';
import { withTenant } from '../../src/db/tenant.ts';
import {
  queueContractorCertificateEmails,
  queueDueContractorEmails,
  type Due,
} from '../../src/domain/certificate-links.ts';
import { renderEmail } from '../../src/email/templates.ts';
import { resendTransport } from '../../src/email/transport.ts';
import { insertLocation } from '../../src/domain/setup.ts';
import { buildServer, DEFAULT_PUBLIC_URL } from '../../src/server.ts';
import { nextIp, signUpAndSignIn, staffMemberOf, type SignedUp } from '../support/accounts.ts';
import { adminClient, runtimeDatabase } from '../support/db.ts';
import { fromOurSite } from '../support/http.ts';
import { isolatedDatabase } from '../support/isolated.ts';
import { closeOutbox, emailsTo } from '../support/outbox.ts';
import { typeByKey, validSignIn } from '../support/sign-in.ts';

isolatedDatabase('contractor_emails');

let db: Database;
let app: FastifyInstance;
let admin: pg.Client;
beforeAll(async () => {
  db = runtimeDatabase();
  app = await buildServer({ db, logLevel: 'silent', allowDraftPacks: true });
  admin = await adminClient();
});
afterAll(async () => {
  await app.close();
  await admin.end();
  await db.destroy();
  await closeOutbox();
});

const PDF = Buffer.from('%PDF-1.4\n% a certificate\n').toString('base64');
const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
  'base64',
).toString('base64');
const day = (offset: number) =>
  new Intl.DateTimeFormat('en-CA', { timeZone: 'UTC' }).format(
    new Date(Date.now() + offset * 86_400_000),
  );
const log = { error: () => undefined };
const runJob = () => queueContractorCertificateEmails(db, DEFAULT_PUBLIC_URL, 14, log);
const ownerReminders = async () => {
  const { rows } = await admin.query<{ n: number }>('SELECT app.queue_document_reminders(14) AS n');
  return rows[0]?.n ?? 0;
};

let people = 0;
/** A contractor with an address of their own, unless told otherwise. */
const contractor = (overrides: Partial<SignInRequest['person']> = {}) => {
  people += 1;
  return {
    firstName: 'Rosa',
    lastName: `Diaz${String(people)}`,
    email: `rosa${String(people)}-${String(Date.now())}@example.com`,
    ...overrides,
  };
};

async function signsIn(
  site: SignedUp,
  person: SignInRequest['person'],
  expiresOn: string | null,
  language: Language = 'en',
) {
  const config = EntryConfig.parse(
    (await app.inject({ method: 'GET', url: `/api/entry/${site.entryToken}` })).json(),
  );
  const request = validSignIn(typeByKey(config, 'contractor'), language, person);
  const res = await app.inject({
    method: 'POST',
    url: `/api/entry/${site.entryToken}/visits`,
    headers: fromOurSite,
    remoteAddress: nextIp(),
    payload: {
      ...request,
      documents: expiresOn ? [{ kind: 'insurance', expiresOn, data: PDF }] : [],
    },
  });
  const body = SignInResponse.parse(res.json());
  if (body.outcome !== 'signed_in') throw new Error(`expected signed_in, got ${body.outcome}`);
  return body;
}

const contractorEmails = async (address: string | null | undefined) =>
  address ? (await emailsTo(address)).filter((e) => e.template === 'certificate_expiring') : [];
const ownerEmails = async (site: SignedUp) =>
  (await emailsTo(site.email)).filter((e) => e.template === 'documents_expiring');

/** The token in a link the email carries: its last path segment. */
const tokenOf = (link: unknown) => {
  if (typeof link !== 'string') throw new Error('no link');
  return new URL(link).pathname.split('/').at(-1) ?? '';
};

/** A site, a contractor due an email, the job run once; the email it sent. */
async function emailed(language: Language = 'en') {
  const site = await signUpAndSignIn(app, 'Linked Foods');
  const person = contractor();
  const signIn = await signsIn(site, person, day(10), language);
  await runJob();
  const [email] = await contractorEmails(person.email);
  if (!email) throw new Error('no contractor email');
  return {
    site,
    person,
    signIn,
    email,
    token: tokenOf(email.data.link),
    stopToken: tokenOf(email.data.stopLink),
  };
}

const upload = (token: string, payload: Record<string, unknown>) =>
  app.inject({
    method: 'POST',
    url: `/api/certificate-links/${token}`,
    headers: fromOurSite,
    remoteAddress: nextIp(),
    payload,
  });

describe('who gets the contractor email', () => {
  it('a certificate 14 days out: the contractor once, and the owners as before', async () => {
    const site = await signUpAndSignIn(app, 'Reminder Foods');
    const person = contractor();
    await signsIn(site, person, day(14));
    expect(await runJob()).toBe(1);
    await ownerReminders();
    const sent = await contractorEmails(person.email);
    expect(sent).toHaveLength(1);
    expect(sent[0]?.language).toBe('en');
    const { link, stopLink, ...rest } = sent[0]?.data ?? {};
    expect(rest).toEqual({
      siteName: 'Plant 1',
      firstName: 'Rosa',
      kind: 'insurance',
      expiresOn: day(14),
    });
    expect(link).toMatch(/^http:\/\/localhost:5173\/c\/[A-Za-z0-9_-]{32}$/);
    expect(stopLink).toMatch(/^http:\/\/localhost:5173\/certificates\/stop\/[A-Za-z0-9_-]{32}$/);
    expect(await ownerEmails(site)).toHaveLength(1);
    // A second run sends nothing more, to either.
    expect(await runJob()).toBe(0);
    expect(await ownerReminders()).toBe(0);
    expect(await contractorEmails(person.email)).toHaveLength(1);
    expect(await ownerEmails(site)).toHaveLength(1);
  });

  it('two instances listing the same certificate send one email', async () => {
    const site = await signUpAndSignIn(app);
    const person = contractor();
    await signsIn(site, person, day(7));
    // Both list it before either writes: the notice lets one through.
    const { rows: due } = await admin.query<Due>(
      'SELECT org_id, document_id FROM app.contractor_certificates_due(14)',
    );
    expect(due.length).toBeGreaterThan(0);
    expect(await queueDueContractorEmails(db, DEFAULT_PUBLIC_URL, due, log)).toBe(due.length);
    expect(await queueDueContractorEmails(db, DEFAULT_PUBLIC_URL, due, log)).toBe(0);
    expect(await contractorEmails(person.email)).toHaveLength(1);
  });

  it('15 days out emails nobody', async () => {
    const site = await signUpAndSignIn(app);
    const person = contractor();
    await signsIn(site, person, day(15));
    await runJob();
    await ownerReminders();
    expect(await contractorEmails(person.email)).toEqual([]);
    expect(await ownerEmails(site)).toEqual([]);
  });

  it('a newer certificate of the same kind stops it', async () => {
    const site = await signUpAndSignIn(app);
    const person = contractor();
    await signsIn(site, person, day(5));
    await signsIn(site, person, day(300));
    await runJob();
    expect(await contractorEmails(person.email)).toEqual([]);
  });

  it('no visit in the last year stops it', async () => {
    const site = await signUpAndSignIn(app);
    const person = contractor();
    await signsIn(site, person, day(5));
    // A visit's sign-in time never changes in the app: set-up skips the guard.
    await admin.query('SET session_replication_role = replica');
    const moved = await admin.query(
      `UPDATE visits SET signed_in_at = now() - interval '400 days'
        WHERE person_id = (SELECT id FROM people WHERE email = $1)`,
      [person.email],
    );
    await admin.query('SET session_replication_role = DEFAULT');
    expect(moved.rowCount).toBe(1);
    await runJob();
    expect(await contractorEmails(person.email)).toEqual([]);
  });

  it('no email address: no contractor email, and the owners still get theirs', async () => {
    const site = await signUpAndSignIn(app);
    const person = contractor({ email: '' });
    await signsIn(site, person, day(5));
    // Another contractor at the same site, with an address, still gets theirs.
    const other = contractor();
    await signsIn(site, other, day(6));
    await runJob();
    expect(await contractorEmails(other.email)).toHaveLength(1);
    await ownerReminders();
    // One contractor email at this site: the other contractor's.
    const queued = await admin.query(
      `SELECT 1 FROM outbound_emails WHERE template = 'certificate_expiring'
          AND org_id = (SELECT org_id FROM users WHERE email = $1)`,
      [site.email],
    );
    expect(queued.rowCount).toBe(1);
    expect(await ownerEmails(site)).toHaveLength(1);
    // Nothing recorded for the contractor: no notice, no link.
    const { rows } = await admin.query<{ notices: string[]; links: number }>(
      `SELECT array_agg(n.notice) AS notices,
              (SELECT count(*)::int FROM certificate_links c WHERE c.person_id = d.person_id) AS links
         FROM documents d JOIN people p ON p.id = d.person_id
         JOIN document_notices n ON n.document_id = d.id
        WHERE p.last_name = $1 GROUP BY d.person_id`,
      [person.lastName],
    );
    expect(rows).toEqual([{ notices: ['expiring'], links: 0 }]);
  });

  it('the demo sends nothing', async () => {
    const site = await signUpAndSignIn(app);
    const person = contractor();
    await signsIn(site, person, day(5));
    await admin.query('SET session_replication_role = replica');
    await admin.query(
      `UPDATE organizations SET is_demo = true
        WHERE id = (SELECT org_id FROM users WHERE email = $1)`,
      [site.email],
    );
    await admin.query('SET session_replication_role = DEFAULT');
    try {
      await runJob();
      expect(await contractorEmails(person.email)).toEqual([]);
      // Nothing written at all: no notice, no link (the outbox's own lock is a second one).
      const written = await admin.query(
        `SELECT 1 FROM certificate_links c JOIN people p ON p.id = c.person_id WHERE p.email = $1
         UNION ALL
         SELECT 1 FROM document_notices n JOIN documents d ON d.id = n.document_id
           JOIN people p ON p.id = d.person_id
          WHERE p.email = $1 AND n.notice = 'expiring_contractor'`,
        [person.email],
      );
      expect(written.rowCount).toBe(0);
    } finally {
      await admin.query('SET session_replication_role = replica');
      await admin.query(
        `UPDATE organizations SET is_demo = false
          WHERE id = (SELECT org_id FROM users WHERE email = $1)`,
        [site.email],
      );
      await admin.query('SET session_replication_role = DEFAULT');
    }
  });

  it('the location setting off stops the contractor email and not the owners’', async () => {
    const site = await signUpAndSignIn(app);
    const get = (cookie = site.cookie) =>
      app.inject({ method: 'GET', url: '/api/staff/contractor-emails', headers: { cookie } });
    const first = ContractorEmailSettings.parse((await get()).json()).locations;
    expect(first).toEqual([
      { id: expect.any(String) as string, name: 'Plant 1', contractorCertificateEmails: true },
    ]);
    const plant1 = first[0]?.id ?? '';
    const put = (locationId: string, on: boolean, cookie = site.cookie) =>
      app.inject({
        method: 'PUT',
        url: '/api/staff/contractor-emails',
        headers: { ...fromOurSite, cookie },
        payload: { locationId, contractorCertificateEmails: on },
      });
    // Owners and admins; not staff.
    const adminCookie = await staffMemberOf(db, site, 'admin');
    const staffCookie = await staffMemberOf(db, site, 'staff');
    expect((await get(staffCookie)).statusCode).toBe(403);
    expect((await put(plant1, false, staffCookie)).statusCode).toBe(403);
    expect((await put(plant1, false, adminCookie)).statusCode).toBe(200);
    // Another site's location, or none: not found.
    expect((await put('00000000-0000-4000-8000-000000000000', false)).statusCode).toBe(404);

    const person = contractor();
    await signsIn(site, person, day(5));
    await runJob();
    await ownerReminders();
    expect(await contractorEmails(person.email)).toEqual([]);
    expect(await ownerEmails(site)).toHaveLength(1);

    // On again: the certificate still due is emailed.
    expect((await put(plant1, true)).statusCode).toBe(200);
    await runJob();
    expect(await contractorEmails(person.email)).toHaveLength(1);
    const { rows } = await admin.query<{ action: string }>(
      `SELECT action FROM audit_log WHERE action = 'contractor_emails.updated'
          AND org_id = (SELECT org_id FROM users WHERE email = $1)`,
      [site.email],
    );
    expect(rows).toHaveLength(2);
  });

  it('with two locations, the setting of the most recent visit’s location decides', async () => {
    const site = await signUpAndSignIn(app);
    const orgId =
      (
        await admin.query<{ org_id: string }>('SELECT org_id FROM users WHERE email = $1', [
          site.email,
        ])
      ).rows[0]?.org_id ?? '';
    const dockToken = `dock_${String(Date.now())}_entry_token`;
    const dock = await withTenant(db, orgId, (tx) =>
      insertLocation(tx, orgId, {
        name: 'Dock B',
        timezone: 'America/Denver',
        entryToken: dockToken,
      }),
    );
    const settings = ContractorEmailSettings.parse(
      (
        await app.inject({
          method: 'GET',
          url: '/api/staff/contractor-emails',
          headers: { cookie: site.cookie },
        })
      ).json(),
    );
    expect(settings.locations.map((l) => l.name)).toEqual(['Plant 1', 'Dock B']);
    // Off at Dock B only.
    await app.inject({
      method: 'PUT',
      url: '/api/staff/contractor-emails',
      headers: { ...fromOurSite, cookie: site.cookie },
      payload: { locationId: dock.id, contractorCertificateEmails: false },
    });
    // Last seen at Dock B: no email. Last seen at Plant 1 (after Dock B): emailed, naming Plant 1.
    const atDock = contractor();
    await signsIn(site, atDock, day(5));
    await signsIn({ ...site, entryToken: dockToken }, atDock, null);
    const backAtPlant = contractor();
    await signsIn({ ...site, entryToken: dockToken }, backAtPlant, day(5));
    await signsIn(site, backAtPlant, null);
    await runJob();
    expect(await contractorEmails(atDock.email)).toEqual([]);
    const sent = await contractorEmails(backAtPlant.email);
    expect(sent.map((e) => e.data.siteName)).toEqual(['Plant 1']);
  });

  it('a person who opted out gets none from that site', async () => {
    const { site, person, stopToken } = await emailed();
    const page = await app.inject({ method: 'GET', url: `/certificates/stop/${stopToken}` });
    expect(page.statusCode).toBe(200);
    expect(page.body).toContain('Plant 1');
    // Opening the page changes nothing.
    expect((await admin.query('SELECT 1 FROM certificate_email_opt_outs')).rowCount).toBe(0);
    // One-click unsubscribe, as a mail app posts it, from no origin of ours.
    const stopped = await app.inject({
      method: 'POST',
      url: `/certificates/stop/${stopToken}`,
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      payload: 'List-Unsubscribe=One-Click',
    });
    expect(stopped.statusCode).toBe(200);
    expect(stopped.body).toContain('unsubscribed');
    // A second certificate for the same person comes due: no email to them.
    await signsIn(site, person, day(12));
    await runJob();
    expect(await contractorEmails(person.email)).toHaveLength(1);
    // The owners still hear about it.
    await ownerReminders();
    expect((await ownerEmails(site)).length).toBeGreaterThan(0);
  });
});

describe('the upload link', () => {
  it('stores a new certificate as the latest, offered at the next sign-in', async () => {
    const { site, signIn, token } = await emailed();
    const page = await app.inject({ method: 'GET', url: `/api/certificate-links/${token}` });
    // A first name and the site's name; nothing else about the person.
    expect(page.json()).toEqual({
      firstName: 'Rosa',
      siteName: 'Plant 1',
      kind: 'insurance',
      language: 'en',
      state: 'open',
      // AI reading is off in this suite (decision 0109).
      aiReading: false,
    });
    const res = await upload(token, { expiresOn: day(400), data: PDF });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ expiresOn: day(400) });
    // The phone's token for the old certificate now leads to the new one.
    const oldToken = signIn.documents[0]?.token ?? '';
    const onFile = await app.inject({
      method: 'GET',
      url: `/api/entry/${site.entryToken}/documents/${oldToken}`,
    });
    expect(onFile.json()).toEqual({ kind: 'insurance', expiresOn: day(400) });
    // And the owners are told of nothing: the new one is the latest.
    expect(await ownerReminders()).toBe(0);
    // Once only.
    expect((await upload(token, { expiresOn: day(500), data: PDF })).statusCode).toBe(410);
    expect(
      (await app.inject({ method: 'GET', url: `/api/certificate-links/${token}` })).json(),
    ).toMatchObject({ state: 'used' });
  });

  it('refuses an expired link, a tampered token and the opt-out token', async () => {
    const { token, stopToken } = await emailed();
    const tampered = `${token.slice(0, -1)}${token.endsWith('A') ? 'B' : 'A'}`;
    expect((await upload(tampered, { expiresOn: day(400), data: PDF })).statusCode).toBe(404);
    expect(
      (await app.inject({ method: 'GET', url: `/api/certificate-links/${tampered}` })).statusCode,
    ).toBe(404);
    expect((await upload(stopToken, { expiresOn: day(400), data: PDF })).statusCode).toBe(404);
    await admin.query(
      `UPDATE certificate_links SET expires_at = now() - interval '1 minute'
        WHERE token_hash = encode(sha256(convert_to($1, 'UTF8')), 'hex')`,
      [token],
    );
    expect(
      (await app.inject({ method: 'GET', url: `/api/certificate-links/${token}` })).json(),
    ).toMatchObject({ state: 'expired' });
    expect((await upload(token, { expiresOn: day(400), data: PDF })).statusCode).toBe(410);
  });

  it('refuses bad files and dates, through the same checks as sign-in', async () => {
    const { token } = await emailed();
    const html = Buffer.from('<html><script>alert(1)</script></html>').toString('base64');
    // A PDF by its first bytes, one byte over 8 MB: only the size check stops it.
    const big = Buffer.alloc(8 * 1024 * 1024 + 1, 0x20);
    big.write('%PDF-1.4\n');
    const tooBig = big.toString('base64');
    expect((await upload(token, { expiresOn: day(400), data: html })).statusCode).toBe(400);
    expect((await upload(token, { expiresOn: day(400), data: tooBig })).statusCode).toBe(400);
    expect((await upload(token, { expiresOn: day(400), data: '' })).statusCode).toBe(400);
    // Already expired, or not after the certificate it replaces.
    expect((await upload(token, { expiresOn: day(-1), data: PDF })).statusCode).toBe(400);
    expect((await upload(token, { expiresOn: day(10), data: PDF })).statusCode).toBe(400);
    // Nothing was stored, and the link still works.
    const ok = await upload(token, { expiresOn: day(400), data: PNG });
    expect(ok.statusCode).toBe(200);
  });

  it('never signs anyone in and takes nothing but a file and a date', async () => {
    const { token } = await emailed();
    const res = await upload(token, {
      expiresOn: day(400),
      data: PDF,
      answers: { q: 'no' },
    });
    expect(res.statusCode).toBe(400);
    const ok = await upload(token, { expiresOn: day(400), data: PDF });
    expect(ok.headers['set-cookie']).toBeUndefined();
  });
});

describe('two sites', () => {
  it('cannot see each other’s links or opt-outs', async () => {
    const a = await emailed();
    await app.inject({ method: 'POST', url: `/certificates/stop/${a.stopToken}`, payload: {} });
    const b = await signUpAndSignIn(app, 'Other Foods');
    const orgOf = async (site: SignedUp) =>
      (
        await admin.query<{ org_id: string }>('SELECT org_id FROM users WHERE email = $1', [
          site.email,
        ])
      ).rows[0]?.org_id ?? '';
    const [orgA, orgB] = [await orgOf(a.site), await orgOf(b)];
    const seen = (orgId: string) =>
      withTenant(db, orgId, async (tx) => ({
        links: (await tx.selectFrom('certificate_links').select('org_id').execute()).length,
        optOuts: (await tx.selectFrom('certificate_email_opt_outs').select('org_id').execute())
          .length,
      }));
    expect(await seen(orgA)).toEqual({ links: 1, optOuts: 1 });
    expect(await seen(orgB)).toEqual({ links: 0, optOuts: 0 });
  });
});

describe('the email', () => {
  const data = {
    siteName: 'Plant 1',
    firstName: 'Rosa',
    kind: 'insurance',
    expiresOn: '2027-03-03',
    link: 'https://app.entrisa.com/c/LINK',
    stopLink: 'https://app.entrisa.com/certificates/stop/STOP',
  };

  it.each(['en', 'es'] as const)('in %s: the link, the opt-out and the postal footer', (lang) => {
    const email = renderEmail('certificate_expiring', data, lang);
    expect(email.text).toContain(data.link);
    expect(email.text).toContain(
      'Clinker Software LLC, 30 E Broadway, Suite 203, Salt Lake City, UT 84111',
    );
    expect(email.text).toContain(
      lang === 'en'
        ? `Don't want these emails? Unsubscribe: ${data.stopLink}`
        : `¿No quiere recibir estos correos? Darse de baja: ${data.stopLink}`,
    );
    expect(email.subject).toContain(lang === 'en' ? 'Mar 3, 2027' : '3 mar 2027');
    expect(email.listUnsubscribe).toBe(data.stopLink);
  });

  it('carries the List-Unsubscribe headers through the sender', async () => {
    const bodies: unknown[] = [];
    const transport = resendTransport(
      { apiKey: 'test-key', from: 'a@example.com' },
      (_url, init) => {
        bodies.push(JSON.parse(typeof init?.body === 'string' ? init.body : ''));
        return Promise.resolve(new Response('{}', { status: 200 }));
      },
    );
    await transport.send({
      to: 'b@example.com',
      ...renderEmail('certificate_expiring', data, 'en'),
    });
    expect(bodies[0]).toMatchObject({
      headers: {
        'List-Unsubscribe': `<${data.stopLink}>`,
        'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click',
      },
    });
  });
});
