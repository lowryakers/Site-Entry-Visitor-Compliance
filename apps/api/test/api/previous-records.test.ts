// Records from a site's previous system (decision 0060): what is accepted, who
// can reach it, how it is kept and removed, and where it shows (the packet)
// and never shows (the visit log, the spreadsheet, the counts).
import { createHash, randomUUID } from 'node:crypto';
import {
  EntryConfig,
  PREVIOUS_RECORD_MAX_BYTES,
  PreviousRecord,
  PreviousRecords,
  SignInResponse,
  VisitSummaries,
} from '@app/shared';
import type { FastifyInstance } from 'fastify';
import { sql } from 'kysely';
import type pg from 'pg';
import { getDocument } from 'pdfjs-dist/legacy/build/pdf.mjs';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Database } from '../../src/db/database.ts';
import { withTenant } from '../../src/db/tenant.ts';
import { detectPreviousRecordType } from '../../src/domain/previous-records.ts';
import { hashToken } from '../../src/domain/tokens.ts';
import { buildServer } from '../../src/server.ts';
import { nextIp, signUpAndSignIn, staffMemberOf, type SignedUp } from '../support/accounts.ts';
import { adminClient, runtimeDatabase } from '../support/db.ts';
import { fromOurSite } from '../support/http.ts';
import { isolatedDatabase } from '../support/isolated.ts';
import { closeOutbox } from '../support/outbox.ts';
import { typeByKey, validSignIn } from '../support/sign-in.ts';

let db: Database;
let app: FastifyInstance;
let admin: pg.Client;

// The retention purge works across every organization: this file has its own database.
isolatedDatabase('previous_records');

beforeAll(async () => {
  db = runtimeDatabase();
  admin = await adminClient();
  app = await buildServer({ db, logLevel: 'silent', allowDraftPacks: true });
});
afterAll(async () => {
  await app.close();
  await db.destroy();
  await admin.end();
  await closeOutbox();
});

const CSV = Buffer.from('Name,Company,Signed in\r\nAna Ruiz,Ruiz HVAC,2026-03-02 07:10\r\n');
const PDF = Buffer.from(
  '%PDF-1.4\n1 0 obj<</Type/Catalog>>endobj\ntrailer<</Root 1 0 R>>\n%%EOF\n',
  'latin1',
);
/** The first bytes of a Windows program. */
const EXE = Buffer.concat([Buffer.from('MZ', 'latin1'), Buffer.alloc(200, 0x90)]);
const sha = (data: Buffer) => createHash('sha256').update(data).digest('hex');

type Site = SignedUp & { orgId: string };
async function newSite(name = 'Old Records Foods'): Promise<Site> {
  const site = await signUpAndSignIn(app, name);
  const token = site.cookie.split('=')[1] ?? '';
  const { rows } = await sql<{
    org_id: string;
  }>`SELECT org_id FROM app.resolve_session(${hashToken(token)})`.execute(db);
  const orgId = rows[0]?.org_id;
  if (!orgId) throw new Error('no session');
  return { ...site, orgId };
}

const upload = (
  cookie: string,
  data: Buffer,
  query: Record<string, string> = { filename: 'lobby-log-2025.csv' },
) =>
  app.inject({
    method: 'POST',
    url: `/api/staff/previous-records?${new URLSearchParams(query).toString()}`,
    headers: { cookie, ...fromOurSite, 'content-type': 'application/octet-stream' },
    remoteAddress: nextIp(),
    payload: data,
  });
const list = (cookie: string) =>
  app.inject({ method: 'GET', url: '/api/staff/previous-records', headers: { cookie } });
const download = (cookie: string, id: string) =>
  app.inject({ method: 'GET', url: `/api/staff/previous-records/${id}`, headers: { cookie } });
const remove = (cookie: string, id: string) =>
  app.inject({
    method: 'DELETE',
    url: `/api/staff/previous-records/${id}`,
    headers: { cookie, ...fromOurSite },
  });

async function uploaded(site: Site, data = CSV, query?: Record<string, string>) {
  const res = await upload(site.cookie, data, query);
  expect(res.statusCode, res.body).toBe(200);
  return PreviousRecord.parse(res.json());
}

describe('what is accepted, by content and size', () => {
  it('takes a CSV and a PDF, and stores each file’s SHA-256 and size', async () => {
    const site = await newSite();
    const csv = await uploaded(site, CSV, {
      filename: 'lobby-log-2025.csv',
      coveredFrom: '2025-01-01',
      coveredTo: '2025-12-31',
    });
    expect(csv).toMatchObject({
      filename: 'lobby-log-2025.csv',
      contentType: 'text/csv',
      sizeBytes: CSV.length,
      sha256: sha(CSV),
      uploadedBy: 'Sam Lee',
      coveredFrom: '2025-01-01',
      coveredTo: '2025-12-31',
    });
    const pdf = await uploaded(site, PDF, { filename: 'Visitor Book Scan.PDF' });
    expect(pdf).toMatchObject({
      contentType: 'application/pdf',
      sha256: sha(PDF),
      coveredFrom: null,
      coveredTo: null,
    });
    // The stored row's hash is the hash of the stored bytes.
    const { rows } = await admin.query<{ sha256: string; data: Buffer }>(
      'SELECT sha256, data FROM previous_records WHERE id = $1',
      [csv.id],
    );
    expect(rows[0]?.sha256).toBe(sha(rows[0]?.data ?? Buffer.alloc(0)));
    expect(rows[0]?.data.equals(CSV)).toBe(true);
    const listed = PreviousRecords.parse((await list(site.cookie)).json());
    expect(listed.map((r) => r.id).sort()).toEqual([csv.id, pdf.id].sort());
  });

  it('refuses a program renamed to .csv, and every other file that is not what its name says', async () => {
    const site = await newSite();
    const refused = [
      [EXE, 'visitors.csv'],
      [Buffer.from('PK\x03\x04 spreadsheet', 'latin1'), 'visitors.csv'],
      [Buffer.from('name,when\n\x00\x01binary', 'latin1'), 'visitors.csv'],
      [CSV, 'visitors.pdf'],
      [PDF, 'visitors.csv'],
      [CSV, 'visitors.txt'],
      [EXE, 'visitors.exe'],
      [Buffer.alloc(0), 'visitors.csv'],
    ] as const;
    for (const [data, filename] of refused) {
      const res = await upload(site.cookie, data, { filename });
      expect(res.statusCode, `${filename}: ${res.body}`).toBe(400);
    }
    expect(PreviousRecords.parse((await list(site.cookie)).json())).toEqual([]);
    // The same rule, directly.
    expect(detectPreviousRecordType(EXE, 'a.csv')).toBeNull();
    expect(detectPreviousRecordType(CSV, 'a.csv')).toBe('text/csv');
    expect(detectPreviousRecordType(Buffer.from('\ufeffName\n', 'utf8'), 'a.CSV')).toBe('text/csv');
    expect(detectPreviousRecordType(Buffer.from('Nuñez\n', 'latin1'), 'a.csv')).toBe('text/csv');
    expect(detectPreviousRecordType(PDF, 'a.pdf')).toBe('application/pdf');
  });

  it('refuses a file over 25 MB, and takes one of exactly 25 MB', async () => {
    const site = await newSite();
    const line = Buffer.from('Ana Ruiz,Ruiz HVAC,2026-03-02\n');
    const fill = (size: number) => {
      const data = Buffer.alloc(size);
      for (let i = 0; i < size; i += line.length) line.copy(data, i);
      return data;
    };
    const over = await upload(site.cookie, fill(PREVIOUS_RECORD_MAX_BYTES + 1));
    expect(over.statusCode).toBe(400);
    expect(over.json<{ error: { message: string } }>().error.message).toMatch(/25 MB/);
    const exact = await upload(site.cookie, fill(PREVIOUS_RECORD_MAX_BYTES));
    expect(exact.statusCode, exact.body).toBe(200);
  });

  it('keeps only the file’s own name, never a path, and dates given as a pair', async () => {
    const site = await newSite();
    const rec = await uploaded(site, CSV, { filename: 'C:\\exports\\..\\old log.csv' });
    expect(rec.filename).toBe('old log.csv');
    const half = await upload(site.cookie, CSV, { filename: 'a.csv', coveredFrom: '2025-01-01' });
    expect(half.statusCode).toBe(400);
    const backwards = await upload(site.cookie, CSV, {
      filename: 'a.csv',
      coveredFrom: '2025-02-01',
      coveredTo: '2025-01-01',
    });
    expect(backwards.statusCode).toBe(400);
  });
});

describe('who can reach them', () => {
  it('gives staff 403 for listing, uploading, downloading and deleting; admins may', async () => {
    const site = await newSite();
    const rec = await uploaded(site);
    const staff = await staffMemberOf(db, site, 'staff');
    expect((await list(staff)).statusCode).toBe(403);
    expect((await upload(staff, CSV)).statusCode).toBe(403);
    expect((await download(staff, rec.id)).statusCode).toBe(403);
    expect((await remove(staff, rec.id)).statusCode).toBe(403);
    const adminCookie = await staffMemberOf(db, site, 'admin');
    expect((await list(adminCookie)).statusCode).toBe(200);
    expect((await download(adminCookie, rec.id)).statusCode).toBe(200);
  });

  it('gives no access without a session: a kiosk holds only an entry token, and hosts never sign in', async () => {
    const site = await newSite();
    const rec = await uploaded(site);
    for (const res of [
      await app.inject({ method: 'GET', url: '/api/staff/previous-records' }),
      await app.inject({ method: 'GET', url: `/api/staff/previous-records/${rec.id}` }),
      await app.inject({
        method: 'GET',
        url: `/api/staff/previous-records/${rec.id}`,
        headers: { authorization: `Bearer ${site.entryToken}` },
      }),
    ])
      expect(res.statusCode).toBe(401);
    // Nothing on the visitor's or kiosk's side names them.
    const entry = await app.inject({ method: 'GET', url: `/api/entry/${site.entryToken}` });
    expect(entry.body).not.toContain(rec.id);
    expect(entry.body).not.toContain('lobby-log');
  });

  it('answers 404 for another site’s file, to download or delete', async () => {
    const a = await newSite('Site A');
    const b = await newSite('Site B');
    const theirs = await uploaded(a);
    expect((await download(b.cookie, theirs.id)).statusCode).toBe(404);
    expect((await remove(b.cookie, theirs.id)).statusCode).toBe(404);
    expect(PreviousRecords.parse((await list(b.cookie)).json())).toEqual([]);
    // Still there for its own site.
    expect((await download(a.cookie, theirs.id)).statusCode).toBe(200);
  });
});

describe('a resend after a lost answer (decision 0125)', () => {
  const auditCount = async (site: Site) =>
    (
      await admin.query<{ n: string }>(
        `SELECT count(*) AS n FROM audit_log
          WHERE org_id = $1 AND action = 'previous_record.uploaded'`,
        [site.orgId],
      )
    ).rows[0]?.n;

  it('makes one record from a request sent twice, one after the other or both at once', async () => {
    const site = await newSite();
    const query = { filename: 'lobby-log-2025.csv', clientId: randomUUID() };
    const first = await upload(site.cookie, CSV, query);
    const again = await upload(site.cookie, CSV, query);
    expect([first.statusCode, again.statusCode]).toEqual([200, 200]);
    expect(PreviousRecord.parse(again.json())).toEqual(PreviousRecord.parse(first.json()));
    // Two at once: the second waits for the first, then finds its record.
    const together = { filename: 'visitor-book.pdf', clientId: randomUUID() };
    const both = await Promise.all([
      upload(site.cookie, PDF, together),
      upload(site.cookie, PDF, together),
    ]);
    expect(both.map((r) => r.statusCode)).toEqual([200, 200]);
    const [a, b] = both.map((r) => PreviousRecord.parse(r.json()));
    expect(a?.id).toBe(b?.id);

    const listed = PreviousRecords.parse((await list(site.cookie)).json());
    expect(listed.map((r) => r.filename).sort()).toEqual([
      'lobby-log-2025.csv',
      'visitor-book.pdf',
    ]);
    expect(await auditCount(site)).toBe('2');
  });

  it('refuses another file under an id already used, at this site or another', async () => {
    const site = await newSite();
    const clientId = randomUUID();
    expect((await upload(site.cookie, CSV, { filename: 'a.csv', clientId })).statusCode).toBe(200);
    const other = await upload(site.cookie, PDF, { filename: 'b.pdf', clientId });
    expect(other.statusCode).toBe(400);
    // Another site using the same id learns nothing of the first site's file.
    const elsewhere = await newSite('Other Records Foods');
    const theirs = await upload(elsewhere.cookie, CSV, { filename: 'a.csv', clientId });
    expect(theirs.statusCode).toBe(400);
    expect(PreviousRecords.parse((await list(elsewhere.cookie)).json())).toEqual([]);
    expect(PreviousRecords.parse((await list(site.cookie)).json())).toHaveLength(1);
  });
});

describe('downloading and deleting', () => {
  it('serves the exact bytes as an attachment, never inline, and never sniffed', async () => {
    const site = await newSite();
    const rec = await uploaded(site, PDF, { filename: 'Libro de visitas – 2025.pdf' });
    const res = await download(site.cookie, rec.id);
    expect(res.statusCode).toBe(200);
    expect(res.rawPayload.equals(PDF)).toBe(true);
    expect(res.headers['content-type']).toBe('application/pdf');
    expect(res.headers['content-disposition']).toBe(
      `attachment; filename="Libro de visitas _ 2025.pdf"; filename*=UTF-8''${encodeURIComponent('Libro de visitas – 2025.pdf')}`,
    );
    expect(res.headers['x-content-type-options']).toBe('nosniff');
    expect(res.headers['content-security-policy']).toMatch(/^sandbox/);
    expect(res.headers['cache-control']).toBe('private, no-store');
  });

  it('deletes the bytes at once; the file is listed and served nowhere after', async () => {
    const site = await newSite();
    const rec = await uploaded(site);
    const res = await remove(site.cookie, rec.id);
    expect(res.statusCode).toBe(200);
    expect(PreviousRecords.parse(res.json())).toEqual([]);
    expect((await download(site.cookie, rec.id)).statusCode).toBe(404);
    expect((await remove(site.cookie, rec.id)).statusCode).toBe(404);
    const { rows } = await admin.query<{ data: Buffer | null; deleted_at: Date | null }>(
      'SELECT data, deleted_at FROM previous_records WHERE id = $1',
      [rec.id],
    );
    expect(rows[0]?.data).toBeNull();
    expect(rows[0]?.deleted_at).not.toBeNull();
  });

  it('writes upload, download and delete to the audit log, with who and when', async () => {
    const site = await newSite();
    const rec = await uploaded(site);
    await download(site.cookie, rec.id);
    await remove(site.cookie, rec.id);
    const entries = await withTenant(db, site.orgId, (tx) =>
      tx
        .selectFrom('audit_log as a')
        .innerJoin('users as u', (j) => j.on(sql`u.id::text`, '=', sql.ref('a.actor_id')))
        .where('a.subject_id', '=', rec.id)
        .select(['a.action', 'a.actor_type', 'u.name', 'a.occurred_at', 'a.data'])
        .orderBy('a.id')
        .execute(),
    );
    expect(entries.map((e) => e.action)).toEqual([
      'previous_record.uploaded',
      'previous_record.downloaded',
      'previous_record.deleted',
    ]);
    for (const e of entries) {
      expect(e.actor_type).toBe('user');
      expect(e.name).toBe('Sam Lee');
      expect(Date.now() - new Date(e.occurred_at).getTime()).toBeLessThan(60_000);
      expect(e.data).toMatchObject({ sha256: sha(CSV) });
    }
  });
});

describe('retention and cancellation', () => {
  const setRetention = (orgId: string, years: number) =>
    admin.query('UPDATE organizations SET retention_years = $2 WHERE id = $1', [orgId, years]);
  const exists = async (id: string) =>
    (await admin.query('SELECT 1 FROM previous_records WHERE id = $1', [id])).rowCount === 1;

  it('removes a file once its site’s period has passed since the last day it covers, or since upload', async () => {
    const site = await newSite();
    await setRetention(site.orgId, 2);
    const expired = await uploaded(site, CSV, {
      filename: 'old.csv',
      coveredFrom: '2020-01-01',
      coveredTo: '2020-12-31',
    });
    const kept = await uploaded(site, CSV, {
      filename: 'recent.csv',
      coveredFrom: '2025-01-01',
      coveredTo: '2025-12-31',
    });
    const undatedOld = await uploaded(site, CSV, { filename: 'undated-old.csv' });
    const undatedNew = await uploaded(site, CSV, { filename: 'undated-new.csv' });
    await admin.query(
      `UPDATE previous_records SET uploaded_at = now() - interval '3 years' WHERE id = $1`,
      [undatedOld.id],
    );
    const { rows } = await sql<{
      n: number;
    }>`SELECT app.purge_expired_previous_records() AS n`.execute(db);
    expect(rows[0]?.n).toBeGreaterThanOrEqual(2);
    expect(await exists(expired.id)).toBe(false);
    expect(await exists(undatedOld.id)).toBe(false);
    expect(await exists(kept.id)).toBe(true);
    expect(await exists(undatedNew.id)).toBe(true);
  });

  it('is part of the nightly retention job', async () => {
    const source = await import('node:fs').then((fs) =>
      fs.readFileSync(new URL('../../src/jobs.ts', import.meta.url), 'utf8'),
    );
    expect(source).toContain('SELECT app.purge_expired_previous_records()');
  });

  it('stays downloadable in the 30 days after cancelling, then goes with the site', async () => {
    const site = await newSite();
    const rec = await uploaded(site);
    const endSubscription = (daysAgo: number) =>
      withTenant(db, site.orgId, (tx) =>
        tx
          .insertInto('subscriptions')
          .values({
            org_id: site.orgId,
            stripe_customer_id: `cus_${site.orgId.slice(0, 8)}`,
            stripe_subscription_id: `sub_${site.orgId.slice(0, 8)}`,
            status: 'canceled',
            last_event_at: new Date(),
            ended_at: new Date(Date.now() - daysAgo * 86_400_000),
          })
          .onConflict((oc) =>
            oc.column('org_id').doUpdateSet({
              ended_at: new Date(Date.now() - daysAgo * 86_400_000),
            }),
          )
          .execute(),
      );
    await endSubscription(10);
    await sql`SELECT app.delete_ended_organizations(${true})`.execute(db);
    const res = await download(site.cookie, rec.id);
    expect(res.statusCode).toBe(200);
    expect(res.rawPayload.equals(CSV)).toBe(true);
    await endSubscription(31);
    await sql`SELECT app.delete_ended_organizations(${true})`.execute(db);
    expect(await exists(rec.id)).toBe(false);
  });
});

describe('the audit packet, and nowhere else', () => {
  const siteDay = (offsetDays = 0) =>
    new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Denver' }).format(
      new Date(Date.now() + offsetDays * 86_400_000),
    );
  async function pdfText(data: Buffer): Promise<string> {
    const pdf = await getDocument({ data: new Uint8Array(data), useSystemFonts: false }).promise;
    const pages: string[] = [];
    for (let n = 1; n <= pdf.numPages; n++) {
      const content = await (await pdf.getPage(n)).getTextContent();
      pages.push(content.items.map((i) => ('str' in i ? i.str : '')).join(' '));
    }
    return pages.join('\n').replace(/\s+/g, ' ');
  }

  it('lists each file in its own section of the packet; the visit log, the spreadsheet and the counts never include it', async () => {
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
    const rec = await uploaded(site, CSV, {
      filename: 'lobbytrack-export.csv',
      coveredFrom: siteDay(-200),
      coveredTo: siteDay(-1),
    });

    const range = new URLSearchParams({ from: siteDay(-30), to: siteDay(1) }).toString();
    const pdf = await app.inject({
      method: 'GET',
      url: `/api/staff/exports/visits.pdf?${range}`,
      headers: { cookie: site.cookie },
    });
    expect(pdf.statusCode).toBe(200);
    const text = await pdfText(pdf.rawPayload);
    expect(text).toContain('Records from your previous system');
    expect(text).toContain(
      'These records were uploaded by the site from its previous system. Entrisa did not capture them and cannot verify their contents.',
    );
    expect(text).toContain('lobbytrack-export.csv');
    expect(text).toContain(`Covers ${siteDay(-200)} to ${siteDay(-1)}`);
    expect(text).toContain('by Sam Lee');
    expect(text).toContain(rec.sha256);
    // The counts are Entrisa's visits only.
    expect(text).toContain('1 visit');
    expect(text).not.toContain('2 visits');

    const csv = await app.inject({
      method: 'GET',
      url: `/api/staff/exports/visits.csv?${range}`,
      headers: { cookie: site.cookie },
    });
    expect(csv.body).not.toContain('lobbytrack-export');
    expect(csv.body).not.toContain(rec.sha256);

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
    expect(JSON.stringify(log)).not.toContain('lobbytrack');
    const onSite = await app.inject({
      method: 'GET',
      url: '/api/staff/on-site',
      headers: { cookie: site.cookie },
    });
    expect(onSite.body).not.toContain('lobbytrack');
  });

  it('leaves out a file whose dates fall outside the packet’s, and shows no section when there is none', async () => {
    const site = await newSite();
    await uploaded(site, CSV, {
      filename: 'long-ago.csv',
      coveredFrom: '2019-01-01',
      coveredTo: '2019-12-31',
    });
    const range = new URLSearchParams({ from: siteDay(-30), to: siteDay(1) }).toString();
    const pdf = await app.inject({
      method: 'GET',
      url: `/api/staff/exports/visits.pdf?${range}`,
      headers: { cookie: site.cookie },
    });
    const text = await pdfText(pdf.rawPayload);
    expect(text).not.toContain('long-ago.csv');
    expect(text).not.toContain('Records from your previous system');
  });
});
