// Reading the names on a paper sheet (decision 0110), with the fake reader:
// a clear sheet; messy handwriting left blank and flagged, never guessed; a
// screening column the model returned, dropped before anything is kept
// (decision 0021); an invalid reply, a failure, a slow reply and a cap, each
// leaving the sheet exactly as it was; AI off; nothing kept as a record until
// the site confirms; corrections as new rows; confirmed rows never a visit,
// a roll-call entry, a count, a visit or auditor search result, a webhook or a
// row in the visit exports; the search inside Paper sheets; who can reach it;
// retention with the sheet; and the audit packet's appendix, the same in the
// site's and the auditor's packet.
import { readFileSync } from 'node:fs';
import {
  AuditorLinkCreated,
  EntryConfig,
  PaperSheets,
  ScannedRowMatches,
  SessionInfo,
  SheetReadingResult,
  SheetScan,
  SignInResponse,
  VisitSummaries,
  type PaperSheet,
  type PaperSheetAdd,
  type ScannedRowsConfirm,
} from '@app/shared';
import type { FastifyInstance } from 'fastify';
import { sql } from 'kysely';
import type pg from 'pg';
import { getDocument } from 'pdfjs-dist/legacy/build/pdf.mjs';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { AI_CAP_DEFAULTS, type AiCaps } from '../../src/ai/caps.ts';
import {
  AI_FILE_IS_DATA,
  AiUnavailable,
  fakeAiReader,
  fakeAiReply,
  type AiReply,
  type AiRequest,
} from '../../src/ai/reader.ts';
import { createAiService } from '../../src/ai/service.ts';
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
import { day, pdfOf } from '../support/uploads.ts';

// The retention purge works across every organization: this file has its own database.
isolatedDatabase('paper_sheet_scan');

const fixture = (name: string) => readFileSync(new URL(`../fixtures/${name}`, import.meta.url));
/** A real photo carrying camera, GPS and XMP metadata, none of which may leave. */
const JPEG = fixture('gps-photo.jpg');
const METADATA_MARKERS = ['MadeUpCam', 'TestModel-GPS', 'GPS 40.7608', 'xmpmeta'];
const PDF = pdfOf(4000);

type Answer = (request: AiRequest) => string | AiReply;
/** What the fake reader answers next; each test sets its own. */
let answer: Answer = fakeAiReply;
const reader = fakeAiReader((r) => answer(r));
let caps: AiCaps = AI_CAP_DEFAULTS;

let db: Database;
let app: FastifyInstance;
let off: FastifyInstance;
let bucketApp: FastifyInstance;
let admin: pg.Client;
let mock: S3Mock;
const quiet = { info: () => undefined, warn: () => undefined };

beforeAll(async () => {
  db = runtimeDatabase();
  admin = await adminClient();
  mock = await startS3Mock();
  const ai = createAiService({
    reader,
    caps: new Proxy({} as AiCaps, { get: (_t, k: keyof AiCaps) => caps[k] }),
    timeoutMs: 200,
  });
  app = await buildServer({ db, logLevel: 'silent', allowDraftPacks: true, ai });
  off = await buildServer({ db, logLevel: 'silent', allowDraftPacks: true });
  bucketApp = await buildServer({
    db,
    logLevel: 'silent',
    allowDraftPacks: true,
    ai,
    storage: s3Storage(settingsFor(mock), quiet),
  });
});
afterAll(async () => {
  await app.close();
  await off.close();
  await bucketApp.close();
  await mock.close();
  await db.destroy();
  await admin.end();
  await closeOutbox();
});
beforeEach(() => {
  answer = fakeAiReply;
  caps = AI_CAP_DEFAULTS;
  reader.calls.length = 0;
});

// ── Helpers ─────────────────────────────────────────────────────────────────

type Site = SignedUp & { orgId: string };
async function newSite(name = 'Scan Day Foods', server = app): Promise<Site> {
  const site = await signUpAndSignIn(server, name);
  const token = site.cookie.split('=')[1] ?? '';
  const { rows } = await sql<{
    org_id: string;
  }>`SELECT org_id FROM app.resolve_session(${hashToken(token)})`.execute(db);
  const orgId = rows[0]?.org_id;
  if (!orgId) throw new Error('no session');
  await admin.query(
    `UPDATE organizations SET created_at = now() - interval '60 days' WHERE id = $1`,
    [orgId],
  );
  return { ...site, orgId };
}

async function addSheet(
  site: Site,
  file: Buffer = JPEG,
  details: Partial<PaperSheetAdd> = {},
): Promise<PaperSheet> {
  const res = await app.inject({
    method: 'POST',
    url: '/api/staff/paper-sheets',
    headers: { cookie: site.cookie, ...fromOurSite },
    remoteAddress: nextIp(),
    payload: {
      filename: 'IMG_2041.jpg',
      coveredFrom: day(-2),
      coveredTo: day(-2),
      data: file.toString('base64'),
      ...details,
    },
  });
  expect(res.statusCode, res.body).toBe(200);
  const sheets = PaperSheets.parse(res.json());
  const newest = [...sheets].sort((a, b) => b.uploadedAt.localeCompare(a.uploadedAt))[0];
  if (!newest) throw new Error('not listed');
  return newest;
}

const readSheet = (cookie: string, id: string, server = app) =>
  server.inject({
    method: 'POST',
    url: `/api/staff/paper-sheets/${id}/reading`,
    headers: { cookie, ...fromOurSite },
    remoteAddress: nextIp(),
  });
const scanOf = (cookie: string, id: string) =>
  app.inject({ method: 'GET', url: `/api/staff/paper-sheets/${id}/scan`, headers: { cookie } });
const confirm = (cookie: string, id: string, body: ScannedRowsConfirm) =>
  app.inject({
    method: 'POST',
    url: `/api/staff/paper-sheets/${id}/rows`,
    headers: { cookie, ...fromOurSite },
    remoteAddress: nextIp(),
    payload: body,
  });
const search = (cookie: string, q: string) =>
  app.inject({
    method: 'GET',
    url: `/api/staff/paper-sheets/search?q=${encodeURIComponent(q)}`,
    headers: { cookie },
  });
const view = (cookie: string, id: string, server = app) =>
  server.inject({ method: 'GET', url: `/api/staff/paper-sheets/${id}/view`, headers: { cookie } });

const f = (value: string | null, legibility: 'clear' | 'unclear' | 'blank' = 'clear') => ({
  value,
  legibility,
});
const BLANK = f(null, 'blank');
const row = (over: Record<string, unknown> = {}) => ({
  date: BLANK,
  visitor_name: f('Ana Ruiz'),
  company: f('Ruiz Hauling'),
  host: f('Sam Lee'),
  time_in: f('8:15'),
  time_out: f('9:40'),
  ...over,
});
const replyOf = (...rows: object[]) => JSON.stringify({ rows });

async function usage(orgId: string) {
  const { rows } = await admin.query<{ outcome: string }>(
    `SELECT outcome FROM ai_usage WHERE org_id = $1 AND feature = 'paper_sheet_reading' ORDER BY created_at, id`,
    [orgId],
  );
  return rows.map((r) => r.outcome);
}
const count = async (table: string, orgId: string) =>
  Number(
    (
      await admin.query<{ n: string }>(`SELECT count(*) AS n FROM ${table} WHERE org_id = $1`, [
        orgId,
      ])
    ).rows[0]?.n,
  );

async function readOk(site: Site, sheet: PaperSheet) {
  const res = await readSheet(site.cookie, sheet.id);
  expect(res.statusCode, res.body).toBe(200);
  const body = SheetReadingResult.parse(res.json());
  if (body.status !== 'read') throw new Error('expected a reading');
  return body.reading;
}

// ── Reading ─────────────────────────────────────────────────────────────────

describe('reading a sheet', () => {
  it('reads a clear sheet into rows to check, sending the stored photo without its metadata, by fixed rules', async () => {
    const site = await newSite();
    const sheet = await addSheet(site, JPEG, { names: ['Typed Name'] });
    answer = () =>
      replyOf(
        row({ date: f(day(-2).slice(5)) }),
        row({ visitor_name: f('José Peña'), company: f('Peña Electric'), time_out: BLANK }),
      );
    const reading = await readOk(site, sheet);
    expect(reading.rows).toEqual([
      {
        date: { value: day(-2), state: 'clear' },
        visitorName: { value: 'Ana Ruiz', state: 'clear' },
        company: { value: 'Ruiz Hauling', state: 'clear' },
        host: { value: 'Sam Lee', state: 'clear' },
        timeIn: { value: '8:15', state: 'clear' },
        timeOut: { value: '9:40', state: 'clear' },
      },
      {
        date: { value: null, state: 'blank' },
        visitorName: { value: 'José Peña', state: 'clear' },
        company: { value: 'Peña Electric', state: 'clear' },
        host: { value: 'Sam Lee', state: 'clear' },
        timeIn: { value: '8:15', state: 'clear' },
        timeOut: { value: null, state: 'blank' },
      },
    ]);
    // What reached the reader: the photo, metadata gone; the fixed rules, never a typed name.
    expect(reader.calls).toHaveLength(1);
    const call = reader.calls[0];
    if (!call || call.file.kind !== 'image') throw new Error('expected an image');
    const sent = call.file.data.toString('latin1');
    for (const marker of METADATA_MARKERS) expect(sent).not.toContain(marker);
    expect(call.feature).toBe('paper_sheet_reading');
    expect(call.system).toContain(AI_FILE_IS_DATA);
    expect(call.system).toMatch(
      /never return any health, illness, symptom, temperature, screening/,
    );
    expect(call.system).toMatch(/Never guess handwriting/);
    expect(`${call.system}${call.instruction}`).not.toContain('Typed Name');
    expect(`${call.system}${call.instruction}`).not.toContain(site.orgId);
    expect(await usage(site.orgId)).toEqual(['read']);
    // The reading waits to be checked; the list says so.
    const listed = PaperSheets.parse(
      (
        await app.inject({
          method: 'GET',
          url: '/api/staff/paper-sheets',
          headers: { cookie: site.cookie },
        })
      ).json(),
    );
    expect(listed[0]).toMatchObject({ id: sheet.id, readingWaiting: true, scannedRows: null });
    // The audit entry says how many, never who.
    const { rows: audit } = await admin.query<{ data: object }>(
      `SELECT data FROM audit_log WHERE org_id = $1 AND action = 'paper_sheet.read'`,
      [site.orgId],
    );
    expect(audit.map((a) => a.data)).toEqual([{ rows: 2, unclear: 0 }]);
  });

  it('leaves messy handwriting blank and flagged, never guessed, whatever value the reply put there', async () => {
    const site = await newSite();
    const sheet = await addSheet(site, PDF, {
      filename: 'week.pdf',
      coveredFrom: day(-6),
      coveredTo: day(-2),
    });
    answer = () =>
      replyOf(
        row({
          // A guess the model should not have made: dropped.
          visitor_name: f('Probably Ana', 'unclear'),
          company: f(null, 'unclear'),
          // A date the sheet does not cover, and one that is not a date: the site checks.
          date: f(day(-30)),
          time_in: f('a very long time written in the box'),
        }),
        row({ date: f('13-45'), host: f('S. L?', 'unclear') }),
        // An empty row: left out.
        row({
          visitor_name: BLANK,
          company: BLANK,
          host: BLANK,
          time_in: BLANK,
          time_out: BLANK,
        }),
      );
    const reading = await readOk(site, sheet);
    expect(reader.calls[0]?.file.kind).toBe('pdf');
    expect(reading.rows).toHaveLength(2);
    expect(reading.rows[0]).toMatchObject({
      date: { value: null, state: 'unclear' },
      visitorName: { value: null, state: 'unclear' },
      company: { value: null, state: 'unclear' },
      timeIn: { value: null, state: 'unclear' },
      timeOut: { value: '9:40', state: 'clear' },
    });
    expect(reading.rows[1]).toMatchObject({
      date: { value: null, state: 'unclear' },
      host: { value: null, state: 'unclear' },
      visitorName: { value: 'Ana Ruiz', state: 'clear' },
    });
    // Nowhere kept, nowhere shown.
    const scan = JSON.stringify((await scanOf(site.cookie, sheet.id)).json());
    expect(scan).not.toContain('Probably Ana');
    expect(scan).not.toContain('S. L?');
    const { rows } = await admin.query<{ rows: unknown }>(
      'SELECT rows FROM paper_sheet_readings WHERE paper_sheet_id = $1',
      [sheet.id],
    );
    expect(JSON.stringify(rows)).not.toContain('Probably Ana');
  });

  it('drops a screening or health column the model returned before anything is kept (decision 0021)', async () => {
    const site = await newSite();
    const sheet = await addSheet(site);
    answer = () =>
      JSON.stringify({
        rows: [
          row({
            feeling_ill: f('YES-FEVER'),
            temperature: f('101.2F'),
            screening_answers: { cough: 'yes-cough' },
          }),
        ],
        screening: [{ question: 'Any symptoms?', answer: 'yes-symptoms' }],
        note: 'symptoms column present',
      });
    const reading = await readOk(site, sheet);
    expect(Object.keys(reading.rows[0] ?? {}).sort()).toEqual(
      ['company', 'date', 'host', 'timeIn', 'timeOut', 'visitorName'].sort(),
    );
    const kept = [
      JSON.stringify(reading),
      JSON.stringify((await scanOf(site.cookie, sheet.id)).json()),
      JSON.stringify(
        (await admin.query('SELECT rows FROM paper_sheet_readings WHERE org_id = $1', [site.orgId]))
          .rows,
      ),
      JSON.stringify(
        (await admin.query('SELECT data FROM audit_log WHERE org_id = $1', [site.orgId])).rows,
      ),
    ].join('\n');
    for (const value of [
      'YES-FEVER',
      '101.2',
      'yes-cough',
      'yes-symptoms',
      'feeling_ill',
      'temperature',
      'screening',
      'symptoms',
    ])
      expect(kept).not.toContain(value);
  });

  it('keeps nothing from a reply that is not the expected JSON, and records it as failed', async () => {
    const site = await newSite();
    const sheet = await addSheet(site, JPEG, { names: ['Ana Ruiz'] });
    const before = (await scanOf(site.cookie, sheet.id)).json<SheetScan>();
    for (const text of [
      'Sure! Here are the names: Ana Ruiz, José Peña',
      '{"rows": [{"visitor_name": "Ana Ruiz"}]}',
      '{"rows": "Ana Ruiz"}',
      '{"rows": [',
      replyOf(...Array.from({ length: 101 }, () => row())),
    ]) {
      answer = () => text;
      const res = await readSheet(site.cookie, sheet.id);
      expect(res.statusCode).toBe(200);
      expect(res.json()).toEqual({ status: 'manual' });
    }
    expect(await usage(site.orgId)).toEqual(Array(5).fill('failed'));
    expect(await count('paper_sheet_readings', site.orgId)).toBe(0);
    expect((await scanOf(site.cookie, sheet.id)).json()).toEqual(before);
  });

  it('falls back to the sheet as it is on a failure, a slow reply, a refusal or a cap, said the same way', async () => {
    const site = await newSite();
    const sheet = await addSheet(site, JPEG, { names: ['Ana Ruiz'] });
    const listBefore = (
      await app.inject({
        method: 'GET',
        url: '/api/staff/paper-sheets',
        headers: { cookie: site.cookie },
      })
    ).json<PaperSheet[]>();
    const answers: Answer[] = [
      () => {
        throw new AiUnavailable('down');
      },
      () => ({ text: replyOf(row()), stop: 'refused', inputTokens: 10, outputTokens: 0 }),
      () => ({ text: replyOf(row()), stop: 'cut_off', inputTokens: 10, outputTokens: 0 }),
    ];
    for (const a of answers) {
      answer = a;
      const res = await readSheet(site.cookie, sheet.id);
      expect(res.json()).toEqual({ status: 'manual' });
    }
    // Slower than the time limit (200 ms here).
    const slow = fakeAiReader(() => replyOf(row()));
    slow.send = (_r, signal) =>
      new Promise((_resolve, reject) => {
        signal.addEventListener('abort', () => {
          reject(new AiUnavailable('timeout'));
        });
      });
    const slowApp = await buildServer({
      db,
      logLevel: 'silent',
      ai: createAiService({ reader: slow, caps: AI_CAP_DEFAULTS, timeoutMs: 50 }),
    });
    expect((await readSheet(site.cookie, sheet.id, slowApp)).json()).toEqual({ status: 'manual' });
    await slowApp.close();
    // Over the day's cap: never sent, and nothing says why.
    caps = { ...AI_CAP_DEFAULTS, paper_sheet_reading: { day: 4, month: 200 } };
    answer = () => replyOf(row());
    reader.calls.length = 0;
    const capped = await readSheet(site.cookie, sheet.id);
    expect(capped.json()).toEqual({ status: 'manual' });
    expect(capped.body).not.toMatch(/cap|limit|quota/i);
    expect(reader.calls).toHaveLength(0);
    expect(await usage(site.orgId)).toEqual(['failed', 'failed', 'failed', 'failed', 'capped']);
    // The sheet is exactly as it was: its typed names, no reading, no rows.
    expect(await count('paper_sheet_readings', site.orgId)).toBe(0);
    const listAfter = (
      await app.inject({
        method: 'GET',
        url: '/api/staff/paper-sheets',
        headers: { cookie: site.cookie },
      })
    ).json<PaperSheet[]>();
    expect(listAfter).toEqual(listBefore);
  });

  it('reads a sheet kept in the bucket, from the copy the server checked', async () => {
    const site = await newSite('Bucket Scan Foods', bucketApp);
    const sheet = await addSheet(site);
    // Moved into the bucket, as a sheet sent there is kept.
    const key = `${site.orgId}/${crypto.randomUUID()}`;
    mock.putObject(key, JPEG, 'image/jpeg');
    await admin.query('BEGIN');
    await admin.query('SET LOCAL session_replication_role = replica');
    await admin.query('UPDATE paper_sheets SET storage_key = $2, data = NULL WHERE id = $1', [
      sheet.id,
      key,
    ]);
    await admin.query('COMMIT');
    answer = () => replyOf(row());
    const res = await readSheet(site.cookie, sheet.id, bucketApp);
    expect(SheetReadingResult.parse(res.json()).status).toBe('read');
    const sent = reader.calls[0]?.file.data.toString('latin1') ?? '';
    expect(sent.length).toBeGreaterThan(100);
    for (const marker of METADATA_MARKERS) expect(sent).not.toContain(marker);
    // Shown beside the rows from this origin (the page allows images from itself alone).
    const shown = await view(site.cookie, sheet.id, bucketApp);
    expect(shown.statusCode).toBe(200);
    expect(shown.rawPayload.equals(JPEG)).toBe(true);
    expect(shown.headers['content-disposition']).toBe('inline');
    // The bucket down: a plain 503, never the bytes of anything else.
    await mock.setFault('error500');
    expect((await view(site.cookie, sheet.id, bucketApp)).statusCode).toBe(503);
    await mock.setFault('none');
  });

  it('is off without the key: no reading, and the session says so', async () => {
    const site = await newSite('Off Foods', off);
    const sheet = await addSheet(site);
    expect((await readSheet(site.cookie, sheet.id, off)).statusCode).toBe(404);
    const me = SessionInfo.parse(
      (
        await off.inject({ method: 'GET', url: '/api/me', headers: { cookie: site.cookie } })
      ).json(),
    );
    expect(me.aiReading).toBe(false);
    const on = SessionInfo.parse(
      (
        await app.inject({ method: 'GET', url: '/api/me', headers: { cookie: site.cookie } })
      ).json(),
    );
    expect(on.aiReading).toBe(true);
    expect(reader.calls).toHaveLength(0);
  });
});

// ── Confirming ──────────────────────────────────────────────────────────────

const ana = { date: day(-2), visitorName: 'Ana Ruiz', company: 'Ruiz Hauling', timeIn: '8:15' };
const jose = { date: day(-2), visitorName: 'José Peña', company: 'Peña Electric', host: 'Sam Lee' };

describe('confirming the rows', () => {
  it('keeps nothing as a record until the site confirms, then keeps the rows as confirmed', async () => {
    const site = await newSite();
    const sheet = await addSheet(site);
    answer = () => replyOf(row(), row({ visitor_name: f('José Peña') }));
    const reading = await readOk(site, sheet);
    expect(await count('paper_sheet_confirmations', site.orgId)).toBe(0);
    expect(await count('paper_sheet_rows', site.orgId)).toBe(0);
    expect(SheetScan.parse((await scanOf(site.cookie, sheet.id)).json()).confirmed).toBeNull();

    const res = await confirm(site.cookie, sheet.id, { readingId: reading.id, rows: [ana, jose] });
    expect(res.statusCode, res.body).toBe(200);
    const scan = SheetScan.parse(res.json());
    expect(scan.reading).toBeNull();
    expect(scan.confirmed?.confirmedBy).toBe('Sam Lee');
    expect(scan.confirmed?.rows.map(({ id: _id, ...r }) => r)).toEqual([
      { ...ana, host: null, timeOut: null },
      { ...jose, timeIn: null, timeOut: null },
    ]);
    // The original sheet and its fingerprint are untouched.
    const { rows } = await admin.query<{ sha256: string; names: string[] }>(
      'SELECT sha256, names FROM paper_sheets WHERE id = $1',
      [sheet.id],
    );
    expect(rows[0]).toEqual({ sha256: sheet.sha256, names: sheet.names });
    const listed = PaperSheets.parse(
      (
        await app.inject({
          method: 'GET',
          url: '/api/staff/paper-sheets',
          headers: { cookie: site.cookie },
        })
      ).json(),
    );
    expect(listed[0]).toMatchObject({ scannedRows: 2, readingWaiting: false });
    const { rows: audit } = await admin.query<{ data: object }>(
      `SELECT data FROM audit_log WHERE org_id = $1 AND action = 'paper_sheet.rows_confirmed'`,
      [site.orgId],
    );
    expect(audit.map((a) => a.data)).toEqual([{ rows: 2, readingId: reading.id }]);
    expect(JSON.stringify(audit)).not.toContain('Ana');
  });

  it('keeps a correction as a new set of rows, never an edit, and the latest is the one shown', async () => {
    const site = await newSite();
    const sheet = await addSheet(site);
    const first = SheetScan.parse(
      (await confirm(site.cookie, sheet.id, { rows: [ana, jose] })).json(),
    );
    const second = SheetScan.parse(
      (
        await confirm(site.cookie, sheet.id, { rows: [{ ...ana, visitorName: 'Ana Ruíz' }] })
      ).json(),
    );
    expect(second.confirmed?.rows.map((r) => r.visitorName)).toEqual(['Ana Ruíz']);
    // Both sets are still there, as they were.
    expect(await count('paper_sheet_confirmations', site.orgId)).toBe(2);
    expect(await count('paper_sheet_rows', site.orgId)).toBe(3);
    const firstIds = first.confirmed?.rows.map((r) => r.id) ?? [];
    const { rows } = await admin.query<{ visitor_name: string }>(
      'SELECT visitor_name FROM paper_sheet_rows WHERE id = ANY($1) ORDER BY position',
      [firstIds],
    );
    expect(rows.map((r) => r.visitor_name)).toEqual(['Ana Ruiz', 'José Peña']);
    // And the database refuses an edit or a delete, whoever asks.
    for (const change of [
      `UPDATE paper_sheet_rows SET visitor_name = 'x' WHERE id = $1`,
      `DELETE FROM paper_sheet_rows WHERE id = $1`,
    ])
      await expect(admin.query(change, [firstIds[0]])).rejects.toThrow(/append-only/);
  });

  it('refuses a day the sheet does not cover, an empty name, and another sheet’s reading', async () => {
    const site = await newSite();
    const sheet = await addSheet(site);
    const other = await addSheet(site, PDF, { filename: 'other.pdf' });
    answer = () => replyOf(row());
    const reading = await readOk(site, other);
    expect(
      (await confirm(site.cookie, sheet.id, { rows: [{ ...ana, date: day(-3) }] })).statusCode,
    ).toBe(400);
    expect(
      (await confirm(site.cookie, sheet.id, { rows: [{ ...ana, visitorName: '  ' }] })).statusCode,
    ).toBe(400);
    expect(
      (await confirm(site.cookie, sheet.id, { rows: [{ ...ana, company: 'a\nb' }] })).statusCode,
    ).toBe(400);
    expect(
      (await confirm(site.cookie, sheet.id, { readingId: reading.id, rows: [ana] })).statusCode,
    ).toBe(404);
    expect(await count('paper_sheet_confirmations', site.orgId)).toBe(0);
  });
});

// ── Who can reach it ────────────────────────────────────────────────────────

describe('who can reach it', () => {
  it('gives staff 403, no session 401, and another site’s sheet 404; admins may', async () => {
    const a = await newSite('Scan Site A');
    const b = await newSite('Scan Site B');
    const sheet = await addSheet(a);
    const staff = await staffMemberOf(db, a, 'staff');
    const calls = (cookie: string) => [
      readSheet(cookie, sheet.id),
      scanOf(cookie, sheet.id),
      confirm(cookie, sheet.id, { rows: [ana] }),
      view(cookie, sheet.id),
      search(cookie, 'Ana'),
    ];
    for (const res of await Promise.all(calls(staff))) expect(res.statusCode).toBe(403);
    for (const res of await Promise.all([
      app.inject({ method: 'GET', url: `/api/staff/paper-sheets/${sheet.id}/scan` }),
      app.inject({ method: 'GET', url: `/api/staff/paper-sheets/${sheet.id}/view` }),
      app.inject({ method: 'GET', url: '/api/staff/paper-sheets/search?q=Ana' }),
      app.inject({
        method: 'GET',
        url: `/api/staff/paper-sheets/${sheet.id}/scan`,
        headers: { authorization: `Bearer ${a.entryToken}` },
      }),
    ]))
      expect(res.statusCode).toBe(401);
    const [read, scan, confirmed, shown] = await Promise.all(calls(b.cookie));
    for (const res of [read, scan, confirmed, shown]) expect(res?.statusCode).toBe(404);
    expect(reader.calls).toHaveLength(0);
    const adminCookie = await staffMemberOf(db, a, 'admin');
    expect((await confirm(adminCookie, sheet.id, { rows: [ana] })).statusCode).toBe(200);
    // Site B's search never finds site A's rows.
    expect(ScannedRowMatches.parse((await search(b.cookie, 'Ana')).json())).toEqual([]);
  });

  it('shows the sheet inline beside its rows, never as a page', async () => {
    const site = await newSite();
    const photo = await addSheet(site);
    const res = await view(site.cookie, photo.id);
    expect(res.statusCode).toBe(200);
    expect(res.rawPayload.equals(JPEG)).toBe(true);
    expect(res.headers['content-type']).toBe('image/jpeg');
    expect(res.headers['content-disposition']).toBe('inline');
    expect(res.headers['content-security-policy']).toBe("sandbox; default-src 'none'");
    expect(res.headers['x-content-type-options']).toBe('nosniff');
    expect(res.headers['cache-control']).toBe('private, no-store');
    const scan = await addSheet(site, PDF, { filename: 'scan.pdf' });
    const pdf = await view(site.cookie, scan.id);
    expect(pdf.headers['content-type']).toBe('application/pdf');
    expect(pdf.headers['x-frame-options']).toBe('SAMEORIGIN');
    expect(res.headers['x-frame-options']).toBe('DENY');
    expect(pdf.headers['content-security-policy']).toBe(
      "default-src 'none'; frame-ancestors 'self'",
    );
  });
});

// ── Kept apart, and found inside Paper sheets alone ─────────────────────────

describe('kept apart from signed visits', () => {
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
  async function auditorToken(site: Site, from: string, to: string) {
    const created = await app.inject({
      method: 'POST',
      url: '/api/staff/auditor-links',
      headers: { cookie: site.cookie, ...fromOurSite },
      payload: { from, to, until: day(7) },
    });
    return new URL(AuditorLinkCreated.parse(created.json()).url).pathname.split('/').at(-1) ?? '';
  }
  const auditorPacket = async (token: string) =>
    pdfText(
      (
        await app.inject({
          method: 'GET',
          url: `/api/auditor/${token}/packet.pdf`,
          remoteAddress: nextIp(),
        })
      ).rawPayload,
    );
  const TITLE = 'Scanned paper records — not digitally signed';
  const SENTENCE =
    "These rows were read from the site's paper sign-in sheets and confirmed by the site. No one signed them in Entrisa, and they are not counted as visits.";

  it('is never a visit, a roll-call entry, a count, a visit or auditor search result, a webhook or a visit export row', async () => {
    const site = await newSite();
    // One real visit today, so every list has something in it.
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
    const sheet = await addSheet(site, JPEG, { coveredFrom: day(-2), coveredTo: day(-1) });
    const scanned = {
      date: day(-1),
      visitorName: 'Zelda Scanwright',
      company: 'Scanco Hauling',
      host: 'Quinn Hostley',
    };
    expect((await confirm(site.cookie, sheet.id, { rows: [scanned] })).statusCode).toBe(200);
    const deliveriesBefore = await count('webhook_deliveries', site.orgId);

    const range = new URLSearchParams({ from: day(-7), to: day(1) }).toString();
    for (const url of [
      '/api/staff/visits',
      '/api/staff/visits?q=Zelda',
      '/api/staff/visits?q=Scanco',
      '/api/staff/visits?q=Quinn',
      '/api/staff/on-site',
      `/api/staff/exports/visits.csv?${range}`,
      `/api/staff/exports/roll-calls.csv?${range}`,
    ]) {
      const res = await app.inject({ method: 'GET', url, headers: { cookie: site.cookie } });
      expect(res.statusCode, url).toBe(200);
      for (const value of ['Zelda', 'Scanwright', 'Scanco', 'Quinn'])
        expect(res.body, url).not.toContain(value);
    }
    expect(
      VisitSummaries.parse(
        (
          await app.inject({
            method: 'GET',
            url: '/api/staff/visits',
            headers: { cookie: site.cookie },
          })
        ).json(),
      ),
    ).toHaveLength(1);
    // A roll call lists Entrisa's visitors on site alone.
    const roll = await app.inject({
      method: 'POST',
      url: '/api/staff/roll-calls',
      headers: { cookie: site.cookie, ...fromOurSite },
      payload: {},
    });
    expect(roll.statusCode, roll.body).toBe(200);
    expect(roll.body).not.toContain('Zelda');
    // The packet counts Entrisa's visits only.
    const text = await packet(site, day(-7), day(1));
    expect(text).toContain('1 visit');
    expect(text).not.toContain('2 visits');
    // The auditor's search of visits never finds a scanned row.
    const token = await auditorToken(site, day(-7), day(1));
    for (const q of ['Zelda', 'Scanco', 'Quinn']) {
      const res = await app.inject({
        method: 'GET',
        url: `/api/auditor/${token}/visits?q=${q}`,
        remoteAddress: nextIp(),
      });
      expect(res.statusCode).toBe(200);
      expect(res.body).not.toContain('Zelda');
    }
    // No webhook: deliveries are for visits alone, and none was added.
    expect(await count('webhook_deliveries', site.orgId)).toBe(deliveriesBefore);
    expect(await count('visits', site.orgId)).toBe(1);
  });

  it('is found by the search inside Paper sheets: confirmed rows, current sets only', async () => {
    const site = await newSite();
    const sheet = await addSheet(site);
    answer = () => replyOf(row({ visitor_name: f('Unconfirmed Person') }));
    await readOk(site, sheet);
    await confirm(site.cookie, sheet.id, { rows: [{ ...ana, visitorName: 'Old Spelling' }] });
    await confirm(site.cookie, sheet.id, { rows: [ana, jose] });
    const find = async (q: string) => {
      const r = await search(site.cookie, q);
      if (r.statusCode !== 200) throw new Error(`${q}: ${r.statusCode} ${r.body}`);
      return ScannedRowMatches.parse(r.json()).map((m) => m.row.visitorName);
    };
    expect(await find('ruiz')).toEqual(['Ana Ruiz']);
    expect(await find('peña electric')).toEqual(['José Peña']);
    expect(await find('Sam Lee')).toEqual(['José Peña']);
    expect(await find('Old Spelling')).toEqual([]);
    expect(await find('Unconfirmed')).toEqual([]);
    expect(await find('%%')).toEqual([]);
    expect(await find('__')).toEqual([]);
    const match = ScannedRowMatches.parse((await search(site.cookie, 'Ana')).json())[0];
    expect(match).toMatchObject({ sheetId: sheet.id, coveredFrom: day(-2), coveredTo: day(-2) });
    expect((await search(site.cookie, 'a')).statusCode).toBe(400);
  });

  it('adds the appendix with its title and sentence to the site’s and the auditor’s packet when confirmed rows fall in its days', async () => {
    const site = await newSite();
    const sheet = await addSheet(site, JPEG, { coveredFrom: day(-3), coveredTo: day(-2) });
    await confirm(site.cookie, sheet.id, {
      rows: [
        { date: day(-3), visitorName: 'Packet Person', company: 'Packet Co', timeIn: '7:05' },
        { date: day(-2), visitorName: 'Second Person' },
      ],
    });
    const text = await packet(site, day(-7), day(1));
    expect(text).toContain(TITLE);
    expect(text).toContain(SENTENCE);
    expect(text).toContain('Scanned paper record (not digitally signed in Entrisa)');
    expect(text).toContain(`Sheet covering ${day(-3)} to ${day(-2)}`);
    expect(text).toContain(sheet.sha256);
    expect(text).toContain(`${day(-3)} · Packet Person`);
    expect(text).toContain('Company: Packet Co · Host: — · In: 7:05 · Out: —');
    expect(text).toContain('by Sam Lee');
    // The paper backup section is as it was.
    expect(text).toContain('Paper backup, not signed evidence');
    expect(text).toContain('No names typed from the sheet');
    // After everything else: the last section.
    expect(text.indexOf(TITLE)).toBeGreaterThan(text.indexOf('Paper backup, not signed evidence'));
    // Spanish.
    const es = await packet(site, day(-7), day(1), 'es');
    expect(es).toContain('Registros en papel escaneados — no firmados digitalmente');
    expect(es).toContain('Packet Person');
    // The auditor's packet is made by the same function: the same appendix.
    const auditor = await auditorPacket(await auditorToken(site, day(-7), day(1)));
    expect(auditor).toContain(TITLE);
    expect(auditor).toContain(SENTENCE);
    expect(auditor).toContain(`${day(-3)} · Packet Person`);
    expect(auditor).toContain(sheet.sha256);
    // Only the rows inside the packet's days.
    const oneDay = await packet(site, day(-2), day(-2));
    expect(oneDay).toContain('Second Person');
    expect(oneDay).not.toContain('Packet Person');
  });

  it('leaves the appendix out when no confirmed row falls in the packet’s days', async () => {
    const site = await newSite();
    const sheet = await addSheet(site, JPEG, { coveredFrom: day(-20), coveredTo: day(-20) });
    // A reading not confirmed, and rows confirmed outside the packet's days.
    answer = () => replyOf(row({ visitor_name: f('Waiting Person') }));
    await readOk(site, sheet);
    const outside = await packet(site, day(-7), day(1));
    expect(outside).not.toContain(TITLE);
    await confirm(site.cookie, sheet.id, { rows: [{ ...ana, date: day(-20) }] });
    expect(await packet(site, day(-7), day(1))).not.toContain(TITLE);
    const token = await auditorToken(site, day(-7), day(1));
    expect(await auditorPacket(token)).not.toContain(TITLE);
    // And a sheet whose rows were all removed shows none.
    const inside = await addSheet(site, PDF, { filename: 'empty.pdf' });
    await confirm(site.cookie, inside.id, { rows: [] });
    const text = await packet(site, day(-7), day(1));
    expect(text).not.toContain(TITLE);
    expect(text).not.toContain('Waiting Person');
  });
});

// ── Retention ───────────────────────────────────────────────────────────────

describe('retention', () => {
  it('removes the readings, confirmations and rows with their sheet, and with the site', async () => {
    const site = await newSite();
    await admin.query('UPDATE organizations SET retention_years = 2 WHERE id = $1', [site.orgId]);
    const expired = await addSheet(site);
    const kept = await addSheet(site, PDF, { filename: 'kept.pdf' });
    for (const sheet of [expired, kept]) {
      answer = () => replyOf(row());
      const reading = await readOk(site, sheet);
      await confirm(site.cookie, sheet.id, { readingId: reading.id, rows: [ana] });
    }
    await admin.query('BEGIN');
    await admin.query('SET LOCAL session_replication_role = replica');
    await admin.query(
      `UPDATE paper_sheets SET covered_from = covered_from - 800, covered_to = covered_to - 800,
              uploaded_at = uploaded_at - interval '800 days',
              recorded_at = recorded_at - interval '800 days' WHERE id = $1`,
      [expired.id],
    );
    await admin.query('COMMIT');
    await sql`SELECT app.purge_expired_paper_sheets()`.execute(db);
    for (const table of ['paper_sheet_readings', 'paper_sheet_confirmations', 'paper_sheet_rows']) {
      const { rows } = await admin.query<{ paper_sheet_id: string }>(
        `SELECT DISTINCT paper_sheet_id FROM ${table} WHERE org_id = $1`,
        [site.orgId],
      );
      expect(
        rows.map((r) => r.paper_sheet_id),
        table,
      ).toEqual([kept.id]);
    }
    await admin.query('SELECT app.delete_organization($1)', [site.orgId]);
    for (const table of ['paper_sheet_readings', 'paper_sheet_confirmations', 'paper_sheet_rows'])
      expect(await count(table, site.orgId), table).toBe(0);
  });
});
