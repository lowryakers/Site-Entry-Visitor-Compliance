// Auditor links (decision 0078): owners and admins share a range for at most
// 30 days; the auditor reads, searches, checks and downloads, each opening is
// an audit entry, and an ended link refuses like an address that never was.
import {
  AuditorCheck,
  AuditorLinkCreated,
  AuditorLinks,
  AuditorView,
  AuditorVisits,
  SignInResponse,
  type EntryConfig,
} from '@app/shared';
import type { FastifyInstance } from 'fastify';
import { sql } from 'kysely';
import { getDocument } from 'pdfjs-dist/legacy/build/pdf.mjs';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Database } from '../../src/db/database.ts';
import { withTenant } from '../../src/db/tenant.ts';
import { hashToken } from '../../src/domain/tokens.ts';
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

const siteDay = (offsetDays = 0) =>
  new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Denver' }).format(
    new Date(Date.now() + offsetDays * 86_400_000),
  );

const staff = (cookie: string, method: 'GET' | 'POST', url: string, payload?: object) =>
  app.inject({ method, url, headers: { ...fromOurSite, cookie }, ...(payload ? { payload } : {}) });

const auditor = (token: string, path = '') =>
  app.inject({ method: 'GET', url: `/api/auditor/${token}${path}`, remoteAddress: nextIp() });

async function share(
  site: SignedUp,
  request = { from: siteDay(-1), to: siteDay(1), until: siteDay(7) },
): Promise<{ id: string; token: string }> {
  const res = await staff(site.cookie, 'POST', '/api/staff/auditor-links', request);
  if (res.statusCode !== 200) throw new Error(res.body);
  const created = AuditorLinkCreated.parse(res.json());
  const token = new URL(created.url).pathname.split('/').at(-1) ?? '';
  expect(new URL(created.url).pathname).toBe(`/auditor/${token}`);
  return { id: created.link.id, token };
}

async function checkIn(
  site: SignedUp,
  person: { firstName: string; lastName: string; company?: string },
  answers: Record<string, string> = {},
): Promise<'signed_in' | 'blocked'> {
  const config = (
    await app.inject({ method: 'GET', url: `/api/entry/${site.entryToken}` })
  ).json<EntryConfig>();
  const request = validSignIn(typeByKey(config, 'guest'), 'en', person);
  Object.assign(request.answers, answers);
  const res = await app.inject({
    method: 'POST',
    url: `/api/entry/${site.entryToken}/visits`,
    headers: fromOurSite,
    remoteAddress: nextIp(),
    payload: request,
  });
  if (res.statusCode !== 200) throw new Error(res.body);
  return SignInResponse.parse(res.json()).outcome;
}

async function orgOf(site: SignedUp): Promise<string> {
  const token = site.cookie.split('=')[1] ?? '';
  const { rows } = await sql<{
    org_id: string;
  }>`SELECT org_id FROM app.resolve_session(${hashToken(token)})`.execute(db);
  const orgId = rows[0]?.org_id;
  if (!orgId) throw new Error('no session');
  return orgId;
}

async function openings(orgId: string, linkId: string): Promise<string[]> {
  const rows = await withTenant(db, orgId, (tx) =>
    tx
      .selectFrom('audit_log')
      .select(['actor_type', 'actor_id', sql<string>`data ->> 'what'`.as('what')])
      .where('action', '=', 'auditor_link.opened')
      .where('subject_id', '=', linkId)
      .orderBy('id')
      .execute(),
  );
  for (const r of rows) expect(r).toMatchObject({ actor_type: 'auditor', actor_id: linkId });
  return rows.map((r) => r.what);
}

async function pdfText(data: Buffer | Uint8Array): Promise<string> {
  const pdf = await getDocument({ data: new Uint8Array(data), useSystemFonts: false }).promise;
  let words = '';
  for (let n = 1; n <= pdf.numPages; n++) {
    const content = await (await pdf.getPage(n)).getTextContent();
    words += ` ${content.items.map((i) => ('str' in i ? i.str : '')).join(' ')}`;
  }
  return words.replace(/\s+/g, ' ');
}

describe('sharing', () => {
  it('owners and admins make a link; other staff cannot make, see or revoke one', async () => {
    const site = await signUpAndSignIn(app, 'Share Foods');
    const { id } = await share(site);
    const adminCookie = await staffMemberOf(db, site, 'admin');
    expect((await staff(adminCookie, 'GET', '/api/staff/auditor-links')).statusCode).toBe(200);
    const staffCookie = await staffMemberOf(db, site);
    for (const [method, url] of [
      ['GET', '/api/staff/auditor-links'],
      ['POST', '/api/staff/auditor-links'],
      ['POST', `/api/staff/auditor-links/${id}/revoke`],
    ] as const)
      expect(
        (
          await staff(staffCookie, method, url, {
            from: siteDay(-1),
            to: siteDay(1),
            until: siteDay(7),
          })
        ).statusCode,
        url,
      ).toBe(403);
  });

  it('works through the end of its last day at the site, 30 days at most, and is audit-logged', async () => {
    const site = await signUpAndSignIn(app, 'Until Foods');
    const range = { from: siteDay(-1), to: siteDay(1) };
    for (const until of [siteDay(31), siteDay(-1)])
      expect(
        (await staff(site.cookie, 'POST', '/api/staff/auditor-links', { ...range, until }))
          .statusCode,
        until,
      ).toBe(400);
    await share(site, { ...range, until: siteDay(30) });
    const { id } = await share(site, { ...range, until: siteDay(0) });
    const links = AuditorLinks.parse(
      (await staff(site.cookie, 'GET', '/api/staff/auditor-links')).json(),
    ).links;
    const today = links.find((l) => l.id === id);
    // Midnight after today, in Denver.
    expect(
      new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Denver' }).format(
        new Date(Date.parse(today?.expiresAt ?? '') - 1),
      ),
    ).toBe(siteDay(0));
    const orgId = await orgOf(site);
    const created = await withTenant(db, orgId, (tx) =>
      tx
        .selectFrom('audit_log')
        .select('subject_id')
        .where('action', '=', 'auditor_link.created')
        .execute(),
    );
    expect(created.map((r) => r.subject_id)).toContain(id);
  });
});

describe('the auditor’s view', () => {
  let site: SignedUp;
  let link: { id: string; token: string };
  beforeAll(async () => {
    site = await signUpAndSignIn(app, 'Audit Foods');
    await checkIn(site, { firstName: 'Rita', lastName: 'Reyes', company: 'Reyes Pest' });
    await checkIn(site, { firstName: 'Omar', lastName: 'Ortiz' });
    link = await share(site);
  });

  it('opens with the site, the range and the newest seal, and logs the opening', async () => {
    const view = AuditorView.parse((await auditor(link.token)).json());
    expect(view).toMatchObject({
      organizationName: 'Audit Foods',
      from: siteDay(-1),
      to: siteDay(1),
      timezone: 'America/Denver',
      seal: null,
    });
    expect(await openings(await orgOf(site), link.id)).toEqual(['page']);
    const listed = AuditorLinks.parse(
      (await staff(site.cookie, 'GET', '/api/staff/auditor-links')).json(),
    ).links.find((l) => l.id === link.id);
    expect(listed?.opened).toBe(1);
  });

  it('searches the range by name or company', async () => {
    const all = AuditorVisits.parse((await auditor(link.token, '/visits')).json());
    expect(all.visits.map((v) => v.visitorName).sort()).toEqual(['Omar Ortiz', 'Rita Reyes']);
    const one = AuditorVisits.parse((await auditor(link.token, '/visits?q=pest')).json());
    expect(one.visits.map((v) => v.visitorName)).toEqual(['Rita Reyes']);
    expect(one.visits[0]?.signatures).toBeGreaterThan(0);
    // A link for other days shows none of these visits.
    const earlier = await share(site, { from: siteDay(-20), to: siteDay(-10), until: siteDay(7) });
    expect(AuditorVisits.parse((await auditor(earlier.token, '/visits')).json()).visits).toEqual(
      [],
    );
  });

  it('checks every wording against its fingerprint', async () => {
    const check = AuditorCheck.parse((await auditor(link.token, '/check')).json());
    expect(check.ok).toBe(true);
    expect(check.wordings.length).toBeGreaterThan(0);
    expect(check.wordings.every((w) => w.matches && w.signatures > 0)).toBe(true);
    expect(check.seals).toMatchObject({ checked: 0, broken: [] });
  });

  it('downloads the same packet the site does, saying whose link made it', async () => {
    const res = await auditor(link.token, '/packet.pdf?language=en');
    expect(res.statusCode).toBe(200);
    expect(res.headers['content-type']).toBe('application/pdf');
    const text = await pdfText(res.rawPayload);
    expect(text).toContain('Audit Foods');
    expect(text).toContain('Rita Reyes');
    expect(text).toContain('an auditor’s link from Sam Lee');
    expect(text).toContain('Records seal');
    expect(text).toContain('tamper-evident');
    const es = await pdfText((await auditor(link.token, '/packet.pdf?language=es')).rawPayload);
    expect(es).toContain('un enlace para auditor de Sam Lee');
    expect(await openings(await orgOf(site), link.id)).toEqual(
      expect.arrayContaining(['page', 'check', 'packet', 'packet']),
    );
  });
});

describe('a link that has ended', () => {
  const routes = ['', '/visits', '/check', '/packet.pdf'];

  it('refuses once revoked, everywhere, as if it never was', async () => {
    const site = await signUpAndSignIn(app, 'Revoke Foods');
    const link = await share(site);
    expect((await auditor(link.token)).statusCode).toBe(200);
    const revoked = await staff(site.cookie, 'POST', `/api/staff/auditor-links/${link.id}/revoke`);
    expect(AuditorLinks.parse(revoked.json()).links.map((l) => l.id)).not.toContain(link.id);
    for (const path of routes) expect((await auditor(link.token, path)).statusCode, path).toBe(404);
    // Revoking again changes nothing.
    expect(
      (await staff(site.cookie, 'POST', `/api/staff/auditor-links/${link.id}/revoke`)).statusCode,
    ).toBe(200);
  });

  it('refuses past its end, and an unknown or malformed token the same way', async () => {
    const site = await signUpAndSignIn(app, 'Expired Foods');
    const link = await share(site);
    await withTenant(db, await orgOf(site), (tx) =>
      tx
        .updateTable('auditor_links')
        .set({
          created_at: sql<Date>`now() - interval '10 days'`,
          expires_at: sql<Date>`now() - interval '1 second'`,
        })
        .where('id', '=', link.id)
        .execute(),
    );
    for (const path of routes) expect((await auditor(link.token, path)).statusCode, path).toBe(404);
    expect((await auditor('A'.repeat(32))).statusCode).toBe(404);
    expect((await auditor('not a token')).statusCode).toBe(404);
  });

  it('opens only its own site’s records', async () => {
    const a = await signUpAndSignIn(app, 'Alpha Foods');
    const b = await signUpAndSignIn(app, 'Beta Foods');
    await checkIn(b, { firstName: 'Beta', lastName: 'Visitor' });
    const link = await share(a);
    expect(AuditorView.parse((await auditor(link.token)).json()).organizationName).toBe(
      'Alpha Foods',
    );
    expect(AuditorVisits.parse((await auditor(link.token, '/visits')).json()).visits).toEqual([]);
  });
});

describe('screening answers', () => {
  it('are nowhere on the auditor’s page, its search, its check or its packet', async () => {
    const site = await signUpAndSignIn(app, 'Screened Foods');
    const config = (
      await app.inject({ method: 'GET', url: `/api/entry/${site.entryToken}` })
    ).json<EntryConfig>();
    const screening = config.visitorTypes.flatMap((t) =>
      t.questions.filter((q) => q.type === 'yes_no' && q.allowedAnswer !== undefined),
    );
    expect(screening.length).toBeGreaterThan(0);
    await checkIn(site, { firstName: 'Passed', lastName: 'Screening' });
    expect(
      await checkIn(site, { firstName: 'Stopped', lastName: 'Atthedoor' }, { illness: 'yes' }),
    ).toBe('blocked');
    const link = await share(site);
    const json = [
      (await auditor(link.token)).body,
      (await auditor(link.token, '/visits')).body,
      (await auditor(link.token, '/check')).body,
    ].join('\n');
    const pdf = await pdfText((await auditor(link.token, '/packet.pdf')).rawPayload);
    for (const q of screening) {
      // Not even the question: the page and the search list visits, not answers.
      expect(json).not.toContain(q.label.en);
      expect(pdf).not.toMatch(
        new RegExp(`${q.label.en.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')} (Yes|No)`),
      );
    }
    for (const text of [json, pdf]) expect(text).not.toContain('Atthedoor');
    expect(json).not.toContain('"answers"');
  });
});
