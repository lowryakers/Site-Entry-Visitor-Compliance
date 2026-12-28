// A paper day turned into a record (decision 0087): what is accepted, who can
// reach it, the fingerprint kept (the server's, never the browser's), the
// packet's own section, never a visit, and the retention purge.
import { createHash } from 'node:crypto';
import {
  AuditorLinkCreated,
  EntryConfig,
  PaperSheetAdded,
  PaperSheets,
  SignInResponse,
  VisitSummaries,
  type PaperSheetAdd,
} from '@app/shared';
import type { FastifyInstance } from 'fastify';
import { sql } from 'kysely';
import type pg from 'pg';
import { getDocument } from 'pdfjs-dist/legacy/build/pdf.mjs';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Database } from '../../src/db/database.ts';
import { hashToken } from '../../src/domain/tokens.ts';
import { buildServer } from '../../src/server.ts';
import { s3Storage } from '../../src/storage/s3.ts';
import { nextIp, signUpAndSignIn, staffMemberOf, type SignedUp } from '../support/accounts.ts';
import { adminClient, runtimeDatabase } from '../support/db.ts';
import { fromOurSite } from '../support/http.ts';
import { isolatedDatabase } from '../support/isolated.ts';
import { closeOutbox } from '../support/outbox.ts';
import { settingsFor, startS3Mock, type S3Mock } from '../support/s3-mock.ts';
import { typeByKey, validSignIn } from '../support/sign-in.ts';
import { day, fileRequest, htmlOf, pdfOf, putTo, ticketFrom } from '../support/uploads.ts';

let db: Database;
let app: FastifyInstance;
let bucketApp: FastifyInstance;
let admin: pg.Client;
let mock: S3Mock;
const quiet = { info: () => undefined, warn: () => undefined };

// The retention purge works across every organization: this file has its own database.
isolatedDatabase('paper_sheets');

beforeAll(async () => {
  db = runtimeDatabase();
  admin = await adminClient();
  mock = await startS3Mock();
  app = await buildServer({ db, logLevel: 'silent', allowDraftPacks: true });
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
  await db.destroy();
  await admin.end();
  await closeOutbox();
});

/** A photo: JPEG's first bytes, then anything. */
const JPEG = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(3000, 0x41)]);
const PDF = pdfOf(5000);
const sha = (data: Buffer) => createHash('sha256').update(data).digest('hex');

type Site = SignedUp & { orgId: string };
/** A site that started on Entrisa `startedDaysAgo` days ago. */
async function newSite(name = 'Paper Day Foods', startedDaysAgo = 60, server = app): Promise<Site> {
  const site = await signUpAndSignIn(server, name);
  const token = site.cookie.split('=')[1] ?? '';
  const { rows } = await sql<{
    org_id: string;
  }>`SELECT org_id FROM app.resolve_session(${hashToken(token)})`.execute(db);
  const orgId = rows[0]?.org_id;
  if (!orgId) throw new Error('no session');
  await admin.query(
    `UPDATE organizations SET created_at = now() - make_interval(days => $2) WHERE id = $1`,
    [orgId, startedDaysAgo],
  );
  return { ...site, orgId };
}

const add = (cookie: string, file: Buffer, details: Partial<PaperSheetAdd> = {}, server = app) =>
  server.inject({
    method: 'POST',
    url: '/api/staff/paper-sheets',
    headers: { cookie, ...fromOurSite },
    remoteAddress: nextIp(),
    payload: {
      filename: 'IMG_2041.jpg',
      coveredFrom: day(-2),
      coveredTo: day(-2),
      data: file.toString('base64'),
      ...details,
    },
  });
const list = (cookie: string) =>
  app.inject({ method: 'GET', url: '/api/staff/paper-sheets', headers: { cookie } });
const download = (cookie: string, id: string) =>
  app.inject({ method: 'GET', url: `/api/staff/paper-sheets/${id}`, headers: { cookie } });

async function added(site: Site, file = JPEG, details: Partial<PaperSheetAdd> = {}) {
  const res = await add(site.cookie, file, details);
  expect(res.statusCode, res.body).toBe(200);
  const { sheetId, sheets } = PaperSheetAdded.parse(res.json());
  const sheet = sheets.find((s) => s.id === sheetId);
  if (!sheet) throw new Error('not listed');
  expect(sheet).toMatchObject({ sha256: sha(file), filename: details.filename ?? 'IMG_2041.jpg' });
  return sheet;
}

describe('what is accepted', () => {
  it('takes a photo or a PDF with its dates and names, and keeps the SHA-256 of the bytes received', async () => {
    const site = await newSite();
    const photo = await added(site, JPEG, {
      coveredFrom: day(-3),
      coveredTo: day(-2),
      names: ['  Ana Ruiz ', 'José Peña'],
    });
    expect(photo).toMatchObject({
      contentType: 'image/jpeg',
      sizeBytes: JPEG.length,
      sha256: sha(JPEG),
      coveredFrom: day(-3),
      coveredTo: day(-2),
      names: ['Ana Ruiz', 'José Peña'],
      uploadedBy: 'Sam Lee',
    });
    const scan = await added(site, PDF, { filename: 'scan.pdf' });
    expect(scan).toMatchObject({ contentType: 'application/pdf', sha256: sha(PDF), names: [] });
    // Listed by the days covered, latest first.
    const sheets = PaperSheets.parse((await list(site.cookie)).json());
    expect(sheets.map((s) => s.id)).toEqual([scan.id, photo.id]);
  });

  it('refuses a file that is not a photo or a PDF, whatever its name, and an empty one', async () => {
    const site = await newSite();
    for (const file of [htmlOf(), Buffer.from('Name,Company\nAna,Ruiz\n'), Buffer.from('MZ')]) {
      const res = await add(site.cookie, file, { filename: 'sheet.pdf' });
      expect(res.statusCode).toBe(400);
      expect(res.json<{ error: { message: string } }>().error.message).toBe(
        'Add a photo or a PDF of the sheet',
      );
    }
    expect(PaperSheets.parse((await list(site.cookie)).json())).toEqual([]);
  });

  it('refuses days still to come, before the site started, out of order, over 31 days, or older than the site keeps', async () => {
    const site = await newSite('Dates Foods', 60);
    const refused = async (details: Partial<PaperSheetAdd>, message: RegExp) => {
      const res = await add(site.cookie, JPEG, details);
      expect(res.statusCode, JSON.stringify(details)).toBe(400);
      expect(res.body).toMatch(message);
    };
    await refused({ coveredFrom: day(0), coveredTo: day(1) }, /days that have passed/);
    await refused(
      { coveredFrom: day(-70), coveredTo: day(-65) },
      /before the site started on Entrisa\. Add that paper under Records from your previous system/,
    );
    await refused({ coveredFrom: day(-2), coveredTo: day(-3) }, /must not be after/);
    await refused({ coveredFrom: day(-40), coveredTo: day(-9) }, /31 days at most/);
    // Today is a day that has passed enough: a sheet for today is fine.
    await added(site, JPEG, { coveredFrom: day(0), coveredTo: day(0) });
    // A site older than its period: days past the period are gone already.
    const old = await newSite('Old Site Foods', 4 * 365);
    await admin.query('UPDATE organizations SET retention_years = 2 WHERE id = $1', [old.orgId]);
    const res = await add(old.cookie, JPEG, {
      coveredFrom: day(-3 * 365),
      coveredTo: day(-3 * 365),
    });
    expect(res.statusCode).toBe(400);
    expect(res.body).toMatch(/older than the records this site keeps/);
  });

  it('takes 100 names at most, each one plain line without a web address', async () => {
    const site = await newSite();
    const names = Array.from({ length: 101 }, (_, i) => `Person ${String(i)}`);
    expect((await add(site.cookie, JPEG, { names })).statusCode).toBe(400);
    expect((await add(site.cookie, JPEG, { names: ['x'.repeat(101)] })).statusCode).toBe(400);
    expect((await add(site.cookie, JPEG, { names: ['Ana\nRuiz'] })).statusCode).toBe(400);
    expect((await add(site.cookie, JPEG, { names: ['see evil.example/x'] })).statusCode).toBe(400);
    expect((await add(site.cookie, JPEG, { names: ['   '] })).statusCode).toBe(400);
    expect((await add(site.cookie, JPEG, { names: names.slice(0, 100) })).statusCode).toBe(200);
  });
});

describe('who can reach them', () => {
  it('gives staff 403 for listing, adding and downloading; admins may', async () => {
    const site = await newSite();
    const sheet = await added(site);
    const staff = await staffMemberOf(db, site, 'staff');
    expect((await list(staff)).statusCode).toBe(403);
    expect((await add(staff, JPEG)).statusCode).toBe(403);
    expect((await download(staff, sheet.id)).statusCode).toBe(403);
    const adminCookie = await staffMemberOf(db, site, 'admin');
    expect((await list(adminCookie)).statusCode).toBe(200);
    expect((await add(adminCookie, PDF, { filename: 'admin.pdf' })).statusCode).toBe(200);
    expect((await download(adminCookie, sheet.id)).statusCode).toBe(200);
  });

  it('gives no access without a session, and 404 for another site’s sheet', async () => {
    const a = await newSite('Site A');
    const b = await newSite('Site B');
    const theirs = await added(a);
    for (const res of [
      await app.inject({ method: 'GET', url: '/api/staff/paper-sheets' }),
      await app.inject({ method: 'GET', url: `/api/staff/paper-sheets/${theirs.id}` }),
      await app.inject({
        method: 'GET',
        url: `/api/staff/paper-sheets/${theirs.id}`,
        headers: { authorization: `Bearer ${a.entryToken}` },
      }),
    ])
      expect(res.statusCode).toBe(401);
    expect((await download(b.cookie, theirs.id)).statusCode).toBe(404);
    expect(PaperSheets.parse((await list(b.cookie)).json())).toEqual([]);
  });
});

describe('the file and its record', () => {
  it('serves the exact bytes as an attachment, and audits adding and opening without names', async () => {
    const site = await newSite();
    const sheet = await added(site, JPEG, { filename: 'Ana Ruiz sheet.jpg', names: ['Ana Ruiz'] });
    const res = await download(site.cookie, sheet.id);
    expect(res.statusCode).toBe(200);
    expect(res.rawPayload.equals(JPEG)).toBe(true);
    expect(res.headers['content-type']).toBe('image/jpeg');
    expect(res.headers['content-disposition']).toMatch(/^attachment;/);
    expect(res.headers['x-content-type-options']).toBe('nosniff');
    const { rows } = await admin.query<{ action: string; data: Record<string, unknown> }>(
      `SELECT action, data FROM audit_log WHERE org_id = $1 AND subject_type = 'paper_sheet' ORDER BY id`,
      [site.orgId],
    );
    expect(rows.map((r) => r.action)).toEqual(['paper_sheet.added', 'paper_sheet.downloaded']);
    expect(rows[0]?.data).toMatchObject({ sha256: sha(JPEG), namesTyped: 1 });
    expect(JSON.stringify(rows)).not.toContain('Ana');
  });

  it('is never changed or removed by the API: rows are added only', async () => {
    const site = await newSite();
    const sheet = await added(site);
    for (const method of ['PUT', 'PATCH', 'DELETE'] as const) {
      const res = await app.inject({
        method,
        url: `/api/staff/paper-sheets/${sheet.id}`,
        headers: { cookie: site.cookie, ...fromOurSite },
        payload: {},
      });
      expect(res.statusCode).toBe(404);
    }
  });

  it('with the bucket on, keeps the server’s SHA-256 of the copy, never the one the browser declared', async () => {
    const site = await newSite('Bucket Foods', 60, bucketApp);
    const body = pdfOf(6000);
    const declared = { ...fileRequest(body), sha256: 'f'.repeat(64) };
    const { ticket } = await ticketFrom(
      bucketApp,
      '/api/staff/paper-sheets/uploads',
      { filename: 'scan.pdf', ...declared },
      { cookie: site.cookie },
    );
    if (!ticket) throw new Error('no ticket');
    expect((await putTo(ticket, body)).status).toBe(200);
    const res = await add(
      site.cookie,
      Buffer.alloc(0),
      { filename: 'scan.pdf', uploadId: ticket.uploadId, data: undefined, names: ['Ana Ruiz'] },
      bucketApp,
    );
    expect(res.statusCode, res.body).toBe(200);
    const [sheet] = PaperSheetAdded.parse(res.json()).sheets;
    expect(sheet?.sha256).toBe(sha(body));
    const row = await admin.query<{ storage_key: string | null; data: Buffer | null }>(
      'SELECT storage_key, data FROM paper_sheets WHERE id = $1',
      [sheet?.id],
    );
    expect(row.rows[0]?.data).toBeNull();
    expect(mock.objects.has(row.rows[0]?.storage_key ?? '')).toBe(true);
    // Named twice, recorded once.
    const twice = await add(
      site.cookie,
      Buffer.alloc(0),
      { filename: 'scan.pdf', uploadId: ticket.uploadId, data: undefined },
      bucketApp,
    );
    expect(twice.statusCode).toBe(400);
    const count = await admin.query('SELECT 1 FROM paper_sheets WHERE org_id = $1', [site.orgId]);
    expect(count.rowCount).toBe(1);
  });
});

describe('a resend (decision 0126)', () => {
  const rowsOf = async (orgId: string) =>
    (await admin.query<{ id: string }>('SELECT id FROM paper_sheets WHERE org_id = $1', [orgId]))
      .rows;
  const addedAudits = async (orgId: string) =>
    (
      await admin.query(
        "SELECT 1 FROM audit_log WHERE org_id = $1 AND action = 'paper_sheet.added'",
        [orgId],
      )
    ).rowCount;

  it('two identical sheets sent at once, with one id, make one sheet, and both are answered "recorded" with it', async () => {
    const site = await newSite();
    const clientId = crypto.randomUUID();
    const [a, b] = await Promise.all([
      add(site.cookie, JPEG, { clientId }),
      add(site.cookie, JPEG, { clientId }),
    ]);
    expect([a.statusCode, b.statusCode], `${a.body} ${b.body}`).toEqual([200, 200]);
    const first = PaperSheetAdded.parse(a.json());
    const second = PaperSheetAdded.parse(b.json());
    expect(first.status).toBe('recorded');
    expect(second.status).toBe('recorded');
    expect(second.sheetId).toBe(first.sheetId);
    expect(await rowsOf(site.orgId)).toEqual([{ id: first.sheetId }]);
    expect(await addedAudits(site.orgId)).toBe(1);
    // Sent again later (the answer was lost): the same sheet, still one.
    const again = await add(site.cookie, JPEG, { clientId });
    expect(PaperSheetAdded.parse(again.json())).toMatchObject({
      status: 'recorded',
      sheetId: first.sheetId,
    });
    expect(await rowsOf(site.orgId)).toHaveLength(1);
    // Another id is another sheet, as before.
    await added(site, JPEG, { clientId: crypto.randomUUID() });
    expect(await rowsOf(site.orgId)).toHaveLength(2);
  });

  it('with the bucket on, the same sheet sent twice at once is one sheet, and a resend with a new upload gets it back', async () => {
    const site = await newSite('Bucket Resend Foods', 60, bucketApp);
    const body = pdfOf(6000);
    const sent = async () => {
      const { ticket } = await ticketFrom(
        bucketApp,
        '/api/staff/paper-sheets/uploads',
        { filename: 'scan.pdf', ...fileRequest(body) },
        { cookie: site.cookie },
      );
      if (!ticket) throw new Error('no ticket');
      expect((await putTo(ticket, body)).status).toBe(200);
      return ticket.uploadId;
    };
    const clientId = crypto.randomUUID();
    const uploadId = await sent();
    const details = { filename: 'scan.pdf', uploadId, data: undefined, clientId };
    const [a, b] = await Promise.all([
      add(site.cookie, Buffer.alloc(0), details, bucketApp),
      add(site.cookie, Buffer.alloc(0), details, bucketApp),
    ]);
    expect([a.statusCode, b.statusCode], `${a.body} ${b.body}`).toEqual([200, 200]);
    const first = PaperSheetAdded.parse(a.json());
    expect(PaperSheetAdded.parse(b.json()).sheetId).toBe(first.sheetId);
    expect(await rowsOf(site.orgId)).toEqual([{ id: first.sheetId }]);
    // The file picked again after "save failed": a new upload, the same id.
    const again = await add(
      site.cookie,
      Buffer.alloc(0),
      { ...details, uploadId: await sent() },
      bucketApp,
    );
    expect(again.statusCode, again.body).toBe(200);
    expect(PaperSheetAdded.parse(again.json()).sheetId).toBe(first.sheetId);
    expect(await rowsOf(site.orgId)).toHaveLength(1);
    expect(await addedAudits(site.orgId)).toBe(1);
  });
});

describe('retention', () => {
  const exists = async (id: string) =>
    (await admin.query('SELECT 1 FROM paper_sheets WHERE id = $1', [id])).rowCount === 1;
  /** Moves a sheet back in time, as only the database's owner can. */
  const backdate = async (id: string, days: number) => {
    await admin.query('BEGIN');
    await admin.query('SET LOCAL session_replication_role = replica');
    await admin.query(
      `UPDATE paper_sheets SET covered_from = covered_from - $2::int, covered_to = covered_to - $2::int,
              uploaded_at = uploaded_at - make_interval(days => $2),
              recorded_at = recorded_at - make_interval(days => $2) WHERE id = $1`,
      [id, days],
    );
    await admin.query('COMMIT');
  };
  const purge = async () =>
    (await sql<{ n: number }>`SELECT app.purge_expired_paper_sheets() AS n`.execute(db)).rows[0]
      ?.n ?? 0;

  it('removes a sheet once its site’s period has passed since it was recorded, with its bucket object and upload', async () => {
    const site = await newSite();
    await admin.query('UPDATE organizations SET retention_years = 2 WHERE id = $1', [site.orgId]);
    const expired = await added(site, JPEG, { filename: 'old.jpg' });
    const kept = await added(site, JPEG, { filename: 'recent.jpg' });
    await backdate(expired.id, 2 * 366 + 2);
    await backdate(kept.id, 2 * 365 - 30);
    // A bucket key on the expired one, and the upload that carried it.
    const key = `${site.orgId}/${crypto.randomUUID()}`;
    await admin.query('BEGIN');
    await admin.query('SET LOCAL session_replication_role = replica');
    await admin.query('UPDATE paper_sheets SET storage_key = $2, data = NULL WHERE id = $1', [
      expired.id,
      key,
    ]);
    await admin.query('COMMIT');
    const { rows: loc } = await admin.query<{ id: string }>(
      'SELECT id FROM locations WHERE org_id = $1',
      [site.orgId],
    );
    const { rows: user } = await admin.query<{ id: string }>(
      `SELECT id FROM users WHERE org_id = $1 AND role = 'owner'`,
      [site.orgId],
    );
    const upload = await admin.query<{ id: string }>(
      `INSERT INTO pending_uploads (org_id, location_id, scope, kind, storage_key, content_type,
         size_bytes, sha256, added_by, state, paper_sheet_id)
       VALUES ($1, $2, 'paper_sheet', 'paper_sheet', $3, 'image/jpeg', 10, $4, $5, 'attached', $6)
       RETURNING id`,
      [
        site.orgId,
        loc[0]?.id,
        `${site.orgId}/${crypto.randomUUID()}`,
        'a'.repeat(64),
        user[0]?.id,
        expired.id,
      ],
    );

    expect(await purge()).toBeGreaterThanOrEqual(1);
    expect(await exists(expired.id)).toBe(false);
    expect(await exists(kept.id)).toBe(true);
    expect(
      (await admin.query('SELECT 1 FROM storage.deletions WHERE storage_key = $1', [key])).rowCount,
    ).toBe(1);
    expect(
      (await admin.query('SELECT 1 FROM pending_uploads WHERE id = $1', [upload.rows[0]?.id]))
        .rowCount,
    ).toBe(0);
  });

  it('keeps a sheet added late for the whole period from the day it was added, so its seal still checks', async () => {
    const site = await newSite('Late Sheet Foods', 3 * 365);
    await admin.query('UPDATE organizations SET retention_years = 2 WHERE id = $1', [site.orgId]);
    // Covers a day two years less two weeks ago, added today.
    const late = await added(site, JPEG, {
      coveredFrom: day(-(2 * 365 - 14)),
      coveredTo: day(-(2 * 365 - 14)),
    });
    // Three weeks on, its days are past the period; the day it was added is not.
    await admin.query('BEGIN');
    await admin.query('SET LOCAL session_replication_role = replica');
    await admin.query(
      `UPDATE paper_sheets SET covered_from = covered_from - 21, covered_to = covered_to - 21,
              uploaded_at = uploaded_at - interval '21 days',
              recorded_at = recorded_at - interval '21 days' WHERE id = $1`,
      [late.id],
    );
    await admin.query('COMMIT');
    await purge();
    expect(await exists(late.id)).toBe(true);
  });

  it('is part of the nightly retention job, and goes with the site when it is deleted', async () => {
    const source = await import('node:fs').then((fs) =>
      fs.readFileSync(new URL('../../src/jobs.ts', import.meta.url), 'utf8'),
    );
    expect(source).toContain('SELECT app.purge_expired_paper_sheets()');
    const site = await newSite();
    const sheet = await added(site);
    // As the nightly job does when a cancelled site's 30 days are over.
    await admin.query('SELECT app.delete_organization($1)', [site.orgId]);
    expect(await exists(sheet.id)).toBe(false);
  });
});

describe('the audit packet, and never a visit', () => {
  async function pdfText(data: Buffer): Promise<string> {
    const pdf = await getDocument({ data: new Uint8Array(data), useSystemFonts: false }).promise;
    const pages: string[] = [];
    for (let n = 1; n <= pdf.numPages; n++) {
      const content = await (await pdf.getPage(n)).getTextContent();
      pages.push(content.items.map((i) => ('str' in i ? i.str : '')).join(' '));
    }
    return pages.join('\n').replace(/\s+/g, ' ');
  }
  const packet = async (site: Site, from: string, to: string, language = 'en') => {
    const res = await app.inject({
      method: 'GET',
      url: `/api/staff/exports/visits.pdf?${new URLSearchParams({ from, to, language }).toString()}`,
      headers: { cookie: site.cookie },
    });
    expect(res.statusCode).toBe(200);
    return pdfText(res.rawPayload);
  };

  it('lists each sheet in its own section of the site’s and the auditor’s packet; visits, counts and the spreadsheet never include it', async () => {
    const site = await newSite();
    const config = EntryConfig.parse(
      (await app.inject({ method: 'GET', url: `/api/entry/${site.entryToken}` })).json(),
    );
    const signIn = await app.inject({
      method: 'POST',
      url: `/api/entry/${site.entryToken}/visits`,
      headers: fromOurSite,
      remoteAddress: nextIp(),
      payload: validSignIn(typeByKey(config, 'guest'), 'en', {
        firstName: 'Today',
        lastName: 'Visitor',
      }),
    });
    expect(SignInResponse.parse(signIn.json()).outcome).toBe('signed_in');
    const sheet = await added(site, JPEG, {
      coveredFrom: day(-3),
      coveredTo: day(-2),
      names: ['Paper Person', 'Otra Persona'],
    });
    const one = await added(site, PDF, {
      filename: 'one.pdf',
      coveredFrom: day(-1),
      coveredTo: day(-1),
    });

    const text = await packet(site, day(-7), day(1));
    expect(text).toContain('Paper backup, not signed evidence');
    expect(text).toContain('No one signed them in Entrisa, and they are not counted as visits.');
    expect(text).toContain(`Covers ${day(-3)} to ${day(-2)}`);
    expect(text).toContain(`Covers ${day(-1)}`);
    expect(text).toContain('Names typed from the sheet (2): Paper Person, Otra Persona');
    expect(text).toContain('No names typed from the sheet');
    expect(text).toContain('by Sam Lee');
    expect(text).toContain(sheet.sha256);
    expect(text).toContain(one.sha256);
    expect(text).toContain('Paper backup sheets: 2 (not counted as visits)');
    // The counts are Entrisa's visits only.
    expect(text).toContain('1 visit');
    expect(text).not.toContain('3 visits');
    // In Spanish too.
    const es = await packet(site, day(-7), day(1), 'es');
    expect(es).toContain('Respaldo en papel, no es evidencia firmada');

    // The auditor's packet is made by the same code, so it has the section too.
    const created = await app.inject({
      method: 'POST',
      url: '/api/staff/auditor-links',
      headers: { cookie: site.cookie, ...fromOurSite },
      payload: { from: day(-7), to: day(1), until: day(7) },
    });
    const token =
      new URL(AuditorLinkCreated.parse(created.json()).url).pathname.split('/').at(-1) ?? '';
    const auditorPdf = await app.inject({
      method: 'GET',
      url: `/api/auditor/${token}/packet.pdf`,
      remoteAddress: nextIp(),
    });
    const auditorText = await pdfText(auditorPdf.rawPayload);
    expect(auditorText).toContain('Paper backup, not signed evidence');
    expect(auditorText).toContain(sheet.sha256);
    // The auditor's search of visits never finds a name typed from a sheet.
    const search = await app.inject({
      method: 'GET',
      url: `/api/auditor/${token}/visits?q=Paper`,
      remoteAddress: nextIp(),
    });
    expect(search.body).not.toContain('Paper Person');

    const range = new URLSearchParams({ from: day(-7), to: day(1) }).toString();
    for (const url of [
      `/api/staff/exports/visits.csv?${range}`,
      `/api/staff/exports/roll-calls.csv?${range}`,
      '/api/staff/visits',
      '/api/staff/on-site',
    ]) {
      const res = await app.inject({ method: 'GET', url, headers: { cookie: site.cookie } });
      expect(res.body, url).not.toContain('Paper Person');
      expect(res.body, url).not.toContain(sheet.sha256);
    }
    const log = VisitSummaries.parse(
      (
        await app.inject({
          method: 'GET',
          url: '/api/staff/visits',
          headers: { cookie: site.cookie },
        })
      ).json(),
    );
    expect(log).toHaveLength(1);
  });

  it('leaves out a sheet whose days fall outside the packet’s, and shows no section when there is none', async () => {
    const site = await newSite();
    await added(site, JPEG, { coveredFrom: day(-40), coveredTo: day(-35) });
    const text = await packet(site, day(-7), day(1));
    expect(text).not.toContain('Paper backup');
    expect(text).not.toContain(sha(JPEG));
  });
});
