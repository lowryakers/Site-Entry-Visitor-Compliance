// Setup help (decision 0074): "Add a list" for hosts and the team, Entrisa as a
// helper for 7 days, and the form sent with "Want us to set this up?", both
// without a bucket (kept in Postgres) and with one (straight to the bucket).
import {
  HELPER_DAYS,
  PeopleList,
  SetupForms,
  SiteContent,
  Team,
  type PeopleListRequest,
} from '@app/shared';
import type { FastifyInstance } from 'fastify';
import type pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { z } from 'zod';
import type { Database } from '../../src/db/database.ts';
import { HELPER_EMAIL } from '../../src/domain/team.ts';
import { renderEmail } from '../../src/email/templates.ts';
import { buildServer } from '../../src/server.ts';
import { s3Storage } from '../../src/storage/s3.ts';
import { nextIp, signUpAndSignIn, staffMemberOf, type SignedUp } from '../support/accounts.ts';
import { adminClient, runtimeDatabase } from '../support/db.ts';
import { fromOurSite } from '../support/http.ts';
import { closeOutbox } from '../support/outbox.ts';
import { settingsFor, startS3Mock, type S3Mock } from '../support/s3-mock.ts';
import { fileRequest, htmlOf, pdfOf, putTo, ticketFrom } from '../support/uploads.ts';

let db: Database;
let admin: pg.Client;
let mock: S3Mock;
let app: FastifyInstance;
let bucketApp: FastifyInstance;
// The clock the server checks a helper's end against; tests move it.
let clock = new Date();
const quiet = { info: () => undefined, warn: () => undefined };

beforeAll(async () => {
  db = runtimeDatabase();
  admin = await adminClient();
  mock = await startS3Mock();
  app = await buildServer({ db, logLevel: 'silent', allowDraftPacks: true, now: () => clock });
  bucketApp = await buildServer({
    db,
    logLevel: 'silent',
    allowDraftPacks: true,
    storage: s3Storage(settingsFor(mock), quiet),
  });
});
afterAll(async () => {
  await app.close();
  await bucketApp.close();
  await mock.close();
  await admin.end();
  await db.destroy();
  await closeOutbox();
});

const call = (
  cookie: string,
  method: 'GET' | 'POST' | 'PUT' | 'DELETE',
  url: string,
  payload?: object,
  server = app,
) =>
  server.inject({
    method,
    url,
    headers: { ...fromOurSite, cookie },
    remoteAddress: nextIp(),
    ...(payload ? { payload } : {}),
  });

const orgOf = async (site: SignedUp) =>
  (await admin.query<{ org_id: string }>('SELECT org_id FROM users WHERE email = $1', [site.email]))
    .rows[0]?.org_id ?? '';

const auditOf = async (orgId: string, action: string) =>
  (
    await admin.query<{ actor_type: string; actor_id: string; data: Record<string, unknown> }>(
      'SELECT actor_type, actor_id, data FROM audit_log WHERE org_id = $1 AND action = $2 ORDER BY id',
      [orgId, action],
    )
  ).rows;

const emailsOf = async (orgId: string, to: string) =>
  (
    await admin.query<{ template: string; language: string; data: Record<string, unknown> }>(
      'SELECT template, language, data FROM outbound_emails WHERE org_id = $1 AND to_address = $2 ORDER BY created_at',
      [orgId, to],
    )
  ).rows;

const csvOf = (n: number, tag: string) =>
  [
    'name,email,language',
    ...Array.from(
      { length: n },
      (_, i) =>
        `Person ${String(i + 1)},p${String(i + 1)}-${tag}@example.com,${i % 2 ? 'es' : 'en'}`,
    ),
  ].join('\n');

const tag = () => Math.random().toString(36).slice(2, 8);

const HostList = z.object({ list: PeopleList, content: SiteContent });
const TeamList = z.object({ list: PeopleList, team: Team });

const hostList = (site: SignedUp, body: PeopleListRequest) =>
  call(site.cookie, 'POST', '/api/staff/hosts/list', body);

describe('Add a list', () => {
  it('adds 50 hosts in one go, with one audit entry each, after a preview that adds none', async () => {
    const site = await signUpAndSignIn(app);
    const orgId = await orgOf(site);
    const csv = csvOf(50, tag());

    const preview = HostList.parse(
      (await hostList(site, { csv, language: 'en', add: false })).json(),
    );
    expect(preview.list.rows).toHaveLength(50);
    expect(preview.list.rows.every((r) => r.problem === null)).toBe(true);
    expect(preview.list.added).toBe(0);
    const before = preview.content.hosts.length;

    const res = await hostList(site, { csv, language: 'en', add: true });
    expect(res.statusCode).toBe(200);
    const done = HostList.parse(res.json());
    expect(done.list.added).toBe(50);
    expect(done.content.hosts).toHaveLength(before + 50);
    expect(done.content.hosts.find((h) => h.name === 'Person 2')?.language).toBe('es');
    const audit = (await auditOf(orgId, 'host.added')).filter((a) => a.data.from === 'list');
    expect(audit).toHaveLength(50);
    expect(audit.every((a) => a.actor_type === 'user')).toBe(true);

    // The same list again: every row is already there, nothing is added.
    const again = HostList.parse((await hostList(site, { csv, language: 'en', add: true })).json());
    expect(again.list.added).toBe(0);
    expect(again.list.rows.every((r) => r.problem === 'already_added')).toBe(true);
  });

  it('names each bad row and why, and adds the good ones', async () => {
    const site = await signUpAndSignIn(app);
    const t = tag();
    // Tab-separated, as a spreadsheet's copy gives it, no header row.
    const csv = [
      `Ana Ruiz\tana-${t}@example.com\tes`,
      `\tnobody-${t}@example.com\ten`,
      `Bo Chen\tnot-an-email\ten`,
      `Cy Diaz\tcy-${t}@example.com\tfr`,
      `Ana Again\tANA-${t}@example.com\t`,
      `Visit www.example.com\tdee-${t}@example.com\ten`,
      `${'X'.repeat(121)}\tlong-${t}@example.com\ten`,
      `=1+2\tformula-${t}@example.com\ten`,
      `Eve Fox\teve-${t}@example.com\t`,
    ].join('\n');
    const { list } = HostList.parse(
      (await hostList(site, { csv, language: 'es', add: true })).json(),
    );
    expect(list.rows.map((r) => [r.line, r.problem])).toEqual([
      [1, null],
      [2, 'name_missing'],
      [3, 'email_invalid'],
      [4, 'language_invalid'],
      [5, 'duplicate_in_list'],
      [6, 'name_has_link'],
      [7, 'name_too_long'],
      // A formula is data: stored as typed, never run.
      [8, null],
      [9, null],
    ]);
    expect(list.added).toBe(3);
    const content = SiteContent.parse(
      (await call(site.cookie, 'GET', '/api/staff/content')).json(),
    );
    // No language given: the one the list was sent with.
    expect(content.hosts.find((h) => h.name === 'Eve Fox')?.language).toBe('es');
    expect(content.hosts.some((h) => h.name === '=1+2')).toBe(true);
  });

  it('adds nothing from a list over 50', async () => {
    const site = await signUpAndSignIn(app);
    const { list } = HostList.parse(
      (await hostList(site, { csv: csvOf(51, tag()), language: 'en', add: true })).json(),
    );
    expect(list.tooMany).toBe(true);
    expect(list.added).toBe(0);
  });

  it('invites 50 team members as staff, each emailed and audited once', async () => {
    const site = await signUpAndSignIn(app);
    const orgId = await orgOf(site);
    const csv = csvOf(50, tag())
      .replace('name,email,language', 'Nombre;Correo;Idioma')
      .replaceAll(',', ';');
    const res = await call(site.cookie, 'POST', '/api/staff/team/list', {
      csv,
      language: 'en',
      add: true,
    });
    expect(res.statusCode).toBe(200);
    const { list, team } = TeamList.parse(res.json());
    expect(list.added).toBe(50);
    expect(team.filter((m) => m.role === 'staff' && m.invited)).toHaveLength(50);
    expect(await auditOf(orgId, 'user.invited')).toHaveLength(50);
    const p2 = await admin.query<{ language: string }>(
      `SELECT language FROM outbound_emails WHERE org_id = $1 AND to_address LIKE 'p2-%'`,
      [orgId],
    );
    expect(p2.rows[0]?.language).toBe('es');
    // Entrisa joins as the helper, never from a list.
    const helperRow = TeamList.parse(
      (
        await call(site.cookie, 'POST', '/api/staff/team/list', {
          csv: `Entrisa,${HELPER_EMAIL},en`,
          language: 'en',
          add: true,
        })
      ).json(),
    );
    expect(helperRow.list.rows[0]?.problem).toBe('already_added');
  });
});

describe('Entrisa as helper', () => {
  it('lets an owner invite Entrisa for 7 days, marks what it changes, and refuses it after', async () => {
    clock = new Date();
    const site = await signUpAndSignIn(app, 'Helper Foods');
    const orgId = await orgOf(site);
    const res = await call(site.cookie, 'POST', '/api/staff/team/helper');
    expect(res.statusCode).toBe(200);
    const helper = Team.parse(res.json()).find((m) => m.email === HELPER_EMAIL);
    expect(helper?.role).toBe('admin');
    expect(helper?.name).toBe('Entrisa');
    const until = new Date(helper?.helperUntil ?? 0).getTime();
    expect(until - clock.getTime()).toBe(HELPER_DAYS * 24 * 3_600_000);
    expect((await auditOf(orgId, 'user.helper_invited'))[0]?.actor_type).toBe('user');

    // The invitation went to the fixed address, nowhere else.
    const [mail] = await emailsOf(orgId, HELPER_EMAIL);
    expect(mail?.template).toBe('invite_link');
    // While it runs, a second invitation is refused; the helper's role cannot change.
    expect((await call(site.cookie, 'POST', '/api/staff/team/helper')).statusCode).toBe(400);
    expect(
      (await call(site.cookie, 'PUT', `/api/staff/team/${helper?.id ?? ''}`, { role: 'staff' }))
        .statusCode,
    ).toBe(400);
    // Nor can Entrisa be brought in as an ordinary member.
    expect(
      (
        await call(site.cookie, 'POST', '/api/staff/team', {
          name: 'Entrisa',
          email: HELPER_EMAIL,
          role: 'admin',
          language: 'en',
        })
      ).statusCode,
    ).toBe(400);

    const token = new URL(String(mail?.data.link)).pathname.split('/').at(-1);
    const consumed = await app.inject({
      method: 'POST',
      url: '/api/auth/consume',
      headers: fromOurSite,
      remoteAddress: nextIp(),
      payload: { token },
    });
    const cookie = [consumed.headers['set-cookie']].flat()[0]?.split(';')[0] ?? '';
    expect(consumed.statusCode).toBe(200);

    // What the helper changes is recorded as Entrisa's ('support').
    const added = await call(cookie, 'POST', '/api/staff/hosts', {
      name: 'Gate Desk',
      email: `gate-${tag()}@example.com`,
      language: 'en',
    });
    expect(added.statusCode).toBe(200);
    const [entry] = await auditOf(orgId, 'host.added');
    expect(entry).toMatchObject({ actor_type: 'support', actor_id: helper?.id });

    // A minute before the end it still works; at the end it is refused at
    // the request, whether or not the job has run.
    clock = new Date(until - 60_000);
    expect((await call(cookie, 'GET', '/api/staff/content')).statusCode).toBe(200);
    clock = new Date(until);
    expect((await call(cookie, 'GET', '/api/staff/content')).statusCode).toBe(401);
    expect((await call(cookie, 'GET', '/api/me')).statusCode).toBe(401);
    // The site's own people are not affected.
    expect((await call(site.cookie, 'GET', '/api/staff/content')).statusCode).toBe(200);
    clock = new Date();
  });

  it('is for owners: admins and staff get 403', async () => {
    const site = await signUpAndSignIn(app);
    const adminCookie = await staffMemberOf(db, site, 'admin');
    const staffCookie = await staffMemberOf(db, site);
    expect((await call(adminCookie, 'POST', '/api/staff/team/helper')).statusCode).toBe(403);
    expect((await call(staffCookie, 'POST', '/api/staff/team/helper')).statusCode).toBe(403);
  });
});

const sendForm = (site: SignedUp, body: Buffer, filename = 'our form.pdf', server = app) =>
  server.inject({
    method: 'POST',
    url: `/api/staff/setup-help/forms?filename=${encodeURIComponent(filename)}`,
    headers: { ...fromOurSite, cookie: site.cookie, 'content-type': 'application/octet-stream' },
    remoteAddress: nextIp(),
    payload: body,
  });

describe('Want us to set this up?', () => {
  it('keeps the form for owners and admins, and emails Entrisa the site name and a link, nothing else', async () => {
    const site = await signUpAndSignIn(app, 'Form Foods');
    const orgId = await orgOf(site);
    const res = await sendForm(site, pdfOf(5000));
    expect(res.statusCode).toBe(200);
    const [form] = SetupForms.parse(res.json());
    expect(form).toMatchObject({ filename: 'our form.pdf', contentType: 'application/pdf' });
    expect(
      new Date(form?.deletesAt ?? 0).getTime() - new Date(form?.uploadedAt ?? 0).getTime(),
    ).toBe(30 * 24 * 3_600_000);

    const [mail] = await emailsOf(orgId, HELPER_EMAIL);
    expect(mail?.template).toBe('setup_help_request');
    expect(Object.keys(mail?.data ?? {}).sort()).toEqual(['link', 'organizationName']);
    expect(mail?.data.organizationName).toBe('Form Foods');
    const rendered = renderEmail('setup_help_request', mail?.data, 'en');
    expect(rendered.text).not.toContain('our form');
    expect(rendered.text).not.toContain(site.email);
    // The staff app lives under /app (the app-links invariant checks every such link).
    expect(new URL(String(mail?.data.link)).pathname + new URL(String(mail?.data.link)).hash).toBe(
      '/app/setup#team',
    );
    // The audit entry outlives the file, so it does not carry its name.
    const [entry] = await auditOf(orgId, 'setup_form.uploaded');
    expect(JSON.stringify(entry?.data)).not.toContain('our form');

    const adminCookie = await staffMemberOf(db, site, 'admin');
    const download = await call(
      adminCookie,
      'GET',
      `/api/staff/setup-help/forms/${form?.id ?? ''}`,
    );
    expect(download.statusCode).toBe(200);
    expect(download.headers['content-disposition']).toMatch(/^attachment;/);
    expect(download.rawPayload.subarray(0, 5).toString()).toBe('%PDF-');

    // Another site cannot see it.
    const other = await signUpAndSignIn(app);
    expect(
      (await call(other.cookie, 'GET', `/api/staff/setup-help/forms/${form?.id ?? ''}`)).statusCode,
    ).toBe(404);
  });

  it('refuses what is not a photo or PDF', async () => {
    const site = await signUpAndSignIn(app);
    expect((await sendForm(site, htmlOf(), 'form.pdf')).statusCode).toBe(400);
  });

  it('with the bucket on, goes straight there and is recorded as the checked copy', async () => {
    const site = await signUpAndSignIn(bucketApp);
    const body = pdfOf(6000);
    const { ticket } = await ticketFrom(
      bucketApp,
      '/api/staff/setup-help/forms/uploads',
      { filename: 'scan.pdf', ...fileRequest(body) },
      { cookie: site.cookie },
    );
    expect(ticket).not.toBeNull();
    if (!ticket) return;
    expect((await putTo(ticket, body)).status).toBe(200);
    const res = await bucketApp.inject({
      method: 'POST',
      url: '/api/staff/setup-help/forms?filename=scan.pdf',
      headers: { ...fromOurSite, cookie: site.cookie },
      remoteAddress: nextIp(),
      payload: { uploadId: ticket.uploadId },
    });
    expect(res.statusCode).toBe(200);
    const [form] = SetupForms.parse(res.json());
    const row = await admin.query<{ storage_key: string | null; data: Buffer | null }>(
      'SELECT storage_key, data FROM setup_forms WHERE id = $1',
      [form?.id],
    );
    expect(row.rows[0]?.data).toBeNull();
    const key = row.rows[0]?.storage_key ?? '';
    expect(mock.objects.has(key)).toBe(true);
    // The object the browser could PUT to is listed for deletion; the copy is kept.
    const listed = (k: string) =>
      admin.query('SELECT 1 FROM storage.deletions WHERE storage_key = $1', [k]);
    const uploaded = await admin.query<{ storage_key: string; state: string }>(
      'SELECT storage_key, state FROM pending_uploads WHERE id = $1',
      [ticket.uploadId],
    );
    expect(uploaded.rows[0]?.state).toBe('attached');
    expect((await listed(uploaded.rows[0]?.storage_key ?? '')).rowCount).toBe(1);
    expect((await listed(key)).rowCount).toBe(0);
    // Named twice, recorded once.
    const twice = await bucketApp.inject({
      method: 'POST',
      url: '/api/staff/setup-help/forms?filename=scan.pdf',
      headers: { ...fromOurSite, cookie: site.cookie },
      remoteAddress: nextIp(),
      payload: { uploadId: ticket.uploadId },
    });
    expect(twice.statusCode).toBe(400);
    // Downloads are a short signed link to the bucket.
    const download = await call(
      site.cookie,
      'GET',
      `/api/staff/setup-help/forms/${form?.id ?? ''}`,
      undefined,
      bucketApp,
    );
    expect(download.statusCode).toBe(302);
  });
});

describe('staff', () => {
  it('get 403 on all of it', async () => {
    const site = await signUpAndSignIn(app);
    const form = SetupForms.parse((await sendForm(site, pdfOf())).json())[0];
    const staff = await staffMemberOf(db, site);
    const list = { csv: 'A,a@example.com,en', language: 'en', add: true };
    const routes: [string, 'GET' | 'POST', object?][] = [
      ['/api/staff/hosts/list', 'POST', list],
      ['/api/staff/team/list', 'POST', list],
      ['/api/staff/team/helper', 'POST'],
      ['/api/staff/setup-help/forms', 'GET'],
      ['/api/staff/setup-help/forms?filename=x.pdf', 'POST', { uploadId: crypto.randomUUID() }],
      [
        '/api/staff/setup-help/forms/uploads',
        'POST',
        { filename: 'x.pdf', ...fileRequest(pdfOf()) },
      ],
      [`/api/staff/setup-help/forms/${form?.id ?? ''}`, 'GET'],
      ['/api/staff/previous-records', 'GET'],
    ];
    for (const [url, method, payload] of routes)
      expect((await call(staff, method, url, payload)).statusCode, url).toBe(403);
  });
});
