// Retention and deletion for files in the bucket (decision 0058): the purge
// lists every object it deletes a row for, in the same statement; the job
// deletes them, twice is harmless; the nightly sweep deletes old objects no row
// refers to and spares young ones and ones with a row; deleting an organization
// lists all its objects. Also the CORS rules the release step sets.
import { EntryConfig, SignInResponse, VisitSummaries } from '@app/shared';
import type { FastifyInstance } from 'fastify';
import { sql } from 'kysely';
import type pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Database } from '../../src/db/database.ts';
import { hashToken } from '../../src/domain/tokens.ts';
import { buildServer } from '../../src/server.ts';
import { applyBucketCors, corsOrigins } from '../../src/storage/cors.ts';
import { processDeletions, sweepNight, sweepOrphans } from '../../src/storage/jobs.ts';
import { s3Storage } from '../../src/storage/s3.ts';
import type { Storage } from '../../src/storage/types.ts';
import { nextIp, signUpAndSignIn, type SignedUp } from '../support/accounts.ts';
import { adminClient, runtimeDatabase } from '../support/db.ts';
import { fromOurSite } from '../support/http.ts';
import { isolatedDatabase } from '../support/isolated.ts';
import { closeOutbox } from '../support/outbox.ts';
import { settingsFor, startS3Mock, type S3Mock } from '../support/s3-mock.ts';
import { typeByKey, validSignIn } from '../support/sign-in.ts';
import { day, fileRequest, pdfOf, putTo, ticketFrom } from '../support/uploads.ts';

// The purge, the deletion job and the sweep work across every organization.
isolatedDatabase('storage_retention');

let db: Database;
let admin: pg.Client;
let mock: S3Mock;
let storage: Storage;
let app: FastifyInstance;
const log = { info: () => undefined, warn: () => undefined, error: () => undefined };

beforeAll(async () => {
  db = runtimeDatabase();
  admin = await adminClient();
  mock = await startS3Mock();
  storage = s3Storage(settingsFor(mock), log);
  app = await buildServer({ db, logLevel: 'silent', allowDraftPacks: true, storage });
});
afterAll(async () => {
  await app.close();
  await mock.close();
  await admin.end();
  await db.destroy();
  await closeOutbox();
});

async function orgOf(site: SignedUp): Promise<string> {
  const token = site.cookie.split('=')[1] ?? '';
  const { rows } = await sql<{
    org_id: string;
  }>`SELECT org_id FROM app.resolve_session(${hashToken(token)})`.execute(db);
  return rows[0]?.org_id ?? '';
}

/** A contractor signs in with a file: sent (on file) or never sent (waiting). */
async function signsInWithFile(site: SignedUp, send: boolean) {
  const file = pdfOf(5000);
  const { ticket } = await ticketFrom(app, `/api/entry/${site.entryToken}/uploads`, {
    kind: 'insurance',
    expiresOn: day(30),
    ...fileRequest(file),
  });
  if (!ticket) throw new Error('no ticket');
  if (send) await putTo(ticket, file);
  const config = EntryConfig.parse(
    (await app.inject({ method: 'GET', url: `/api/entry/${site.entryToken}` })).json(),
  );
  const res = await app.inject({
    method: 'POST',
    url: `/api/entry/${site.entryToken}/visits`,
    headers: fromOurSite,
    remoteAddress: nextIp(),
    payload: {
      ...validSignIn(typeByKey(config, 'contractor'), 'en', {
        firstName: send ? 'Sent' : 'Unsent',
        lastName: crypto.randomUUID().slice(0, 6),
      }),
      documents: [{ kind: 'insurance', uploadId: ticket.uploadId }],
    },
  });
  if (SignInResponse.parse(res.json()).outcome !== 'signed_in') throw new Error('not signed in');
  // A file that arrived is kept under the copy's key (decision 0058, swap-proof);
  // one that never arrived keeps only its upload slot.
  const uploadedKey = new URL(ticket.url).pathname.split('/').slice(-2).join('/');
  const { rows } = await admin.query<{ storage_key: string }>(
    'SELECT d.storage_key FROM documents d JOIN pending_uploads p ON p.document_id = d.id WHERE p.id = $1',
    [ticket.uploadId],
  );
  return { uploadId: ticket.uploadId, key: rows[0]?.storage_key ?? uploadedKey, uploadedKey };
}

/** Makes every visit and document of an org three years old (set-up only, triggers off). */
async function ageOrg(orgId: string) {
  await admin.query('SET session_replication_role = replica');
  try {
    await admin.query(
      `UPDATE visits SET signed_in_at = now() - interval '3 years',
         signed_out_at = now() - interval '3 years' + interval '1 hour', signed_out_method = 'self'
       WHERE org_id = $1`,
      [orgId],
    );
    await admin.query(
      `UPDATE documents SET uploaded_at = now() - interval '3 years', expires_on = (now() - interval '3 years')::date WHERE org_id = $1`,
      [orgId],
    );
  } finally {
    await admin.query('SET session_replication_role = DEFAULT');
  }
}

const queued = async (key: string) =>
  (
    await admin.query<{ deleted_at: Date | null }>(
      'SELECT deleted_at FROM storage.deletions WHERE storage_key = $1',
      [key],
    )
  ).rows;

describe('the purge and the deletion job', () => {
  it('purging a document lists its object in the same statement; the job deletes it; twice is safe', async () => {
    const site = await signUpAndSignIn(app);
    const orgId = await orgOf(site);
    const sent = await signsInWithFile(site, true);
    const unsent = await signsInWithFile(site, false);
    expect(mock.objects.has(sent.key)).toBe(true);
    await ageOrg(orgId);

    await sql`SELECT app.purge_expired_records()`.execute(db);
    // The document's object, and the never-received upload's slot.
    expect(await queued(sent.key)).toHaveLength(1);
    expect(await queued(unsent.key)).toHaveLength(1);
    const visits = VisitSummaries.parse(
      (
        await app.inject({
          method: 'GET',
          url: '/api/staff/visits',
          headers: { cookie: site.cookie },
        })
      ).json(),
    );
    expect(visits).toEqual([]);

    const first = await processDeletions(db, storage, log);
    expect(first.deleted).toBeGreaterThanOrEqual(2);
    expect(mock.objects.has(sent.key)).toBe(false);
    expect((await queued(sent.key))[0]?.deleted_at).not.toBeNull();
    // Nothing left to claim; and a key listed again (already gone) is still success.
    expect((await processDeletions(db, storage, log)).claimed).toBe(0);
    await admin.query('INSERT INTO storage.deletions (storage_key) VALUES ($1)', [sent.key]);
    expect(await processDeletions(db, storage, log)).toMatchObject({
      claimed: 1,
      deleted: 1,
      failed: 0,
    });
  });

  it('never deletes an object a row still holds, even if listed by mistake', async () => {
    const site = await signUpAndSignIn(app);
    const sent = await signsInWithFile(site, true);
    await admin.query('INSERT INTO storage.deletions (storage_key) VALUES ($1)', [sent.key]);
    await processDeletions(db, storage, log);
    expect(mock.objects.has(sent.key)).toBe(true);
  });

  it('a bucket that is down leaves the list for later', async () => {
    const key = `${crypto.randomUUID()}/${crypto.randomUUID()}`;
    mock.putObject(key, pdfOf(10), 'application/pdf');
    await admin.query('INSERT INTO storage.deletions (storage_key) VALUES ($1)', [key]);
    await mock.setFault('error500');
    const down = s3Storage(settingsFor(mock), log);
    try {
      expect((await processDeletions(db, down, log)).deleted).toBe(0);
    } finally {
      await mock.setFault('none');
    }
    expect((await queued(key))[0]?.deleted_at).toBeNull();
    await admin.query('UPDATE storage.deletions SET claimed_until = NULL WHERE storage_key = $1', [
      key,
    ]);
    await processDeletions(db, storage, log);
    expect(mock.objects.has(key)).toBe(false);
  });

  it('deleting an organization lists every object it had', async () => {
    const site = await signUpAndSignIn(app);
    const orgId = await orgOf(site);
    const sent = await signsInWithFile(site, true);
    const unsent = await signsInWithFile(site, false);
    await admin.query('SELECT app.delete_organization($1)', [orgId]);
    // Listed by its document and by the upload it came from: twice is harmless
    // (a delete of a missing object is success).
    expect((await queued(sent.key)).length).toBeGreaterThanOrEqual(1);
    expect(await queued(unsent.key)).toHaveLength(1);
    await processDeletions(db, storage, log);
    expect(mock.objects.has(sent.key)).toBe(false);
  });
});

describe('the nightly orphan sweep', () => {
  it('deletes an old orphan, spares a young one and one with a row; dry run only counts; capped', async () => {
    const site = await signUpAndSignIn(app);
    const orgId = await orgOf(site);
    const kept = await signsInWithFile(site, true);
    const twoDaysAgo = new Date(Date.now() - 48 * 3_600_000);
    const old1 = `${orgId}/${crypto.randomUUID()}`;
    const old2 = `${orgId}/${crypto.randomUUID()}`;
    const young = `${orgId}/${crypto.randomUUID()}`;
    mock.putObject(old1, pdfOf(10), 'application/pdf', twoDaysAgo);
    mock.putObject(old2, pdfOf(10), 'application/pdf', twoDaysAgo);
    mock.putObject(young, pdfOf(10), 'application/pdf', new Date(Date.now() - 3_600_000));
    const keptObj = mock.objects.get(kept.key);
    if (keptObj) keptObj.lastModified = twoDaysAgo;

    const dry = await sweepOrphans(db, storage, log, { dryRun: true });
    expect(dry.orphans).toBeGreaterThanOrEqual(2);
    expect(dry.deleted).toBe(0);
    expect(mock.objects.has(old1)).toBe(true);

    const capped = await sweepOrphans(db, storage, log, { dryRun: false, maxDeletes: 1 });
    expect(capped).toMatchObject({ deleted: 1, capped: true });
    await sweepOrphans(db, storage, log, { dryRun: false });
    expect(mock.objects.has(old1)).toBe(false);
    expect(mock.objects.has(old2)).toBe(false);
    expect(mock.objects.has(young)).toBe(true);
    expect(mock.objects.has(kept.key)).toBe(true);
  });

  it('runs from 02:30 in Denver, once per Denver night', () => {
    expect(sweepNight(new Date('2026-12-12T09:29:00Z'))).toBeNull(); // 02:29 MST
    expect(sweepNight(new Date('2026-12-12T09:30:00Z'))).toBe('2026-12-12');
    expect(sweepNight(new Date('2026-12-13T06:59:00Z'))).toBe('2026-12-12'); // 23:59 MST
  });
});

describe('the bucket CORS rules', () => {
  it('allow PUT, GET and HEAD from the app origin and the extra ones; idempotent', async () => {
    const origins = corsOrigins('https://app.entrisa.com/', 'https://staging.entrisa.com, ');
    expect(origins).toEqual(['https://app.entrisa.com', 'https://staging.entrisa.com']);
    const first = await applyBucketCors(settingsFor(mock), origins);
    const second = await applyBucketCors(settingsFor(mock), origins);
    expect(first).toEqual({ ok: true, origins });
    expect(second).toEqual(first);
    const rules = mock.cors ?? '';
    for (const part of [
      '<AllowedOrigin>https://app.entrisa.com</AllowedOrigin>',
      '<AllowedMethod>PUT</AllowedMethod>',
      '<AllowedMethod>GET</AllowedMethod>',
      '<AllowedMethod>HEAD</AllowedMethod>',
      '<AllowedHeader>x-amz-*</AllowedHeader>',
      '<ExposeHeader>ETag</ExposeHeader>',
      '<MaxAgeSeconds>3000</MaxAgeSeconds>',
    ])
      expect(rules).toContain(part);
    expect(rules).not.toContain(mock.secretAccessKey);
  });

  it('a bucket that does not answer is a warning result within the time limit, not a crash', async () => {
    await mock.setFault('hang');
    try {
      const started = performance.now();
      const r = await applyBucketCors(settingsFor(mock), ['https://app.entrisa.com'], 300);
      expect(r.ok).toBe(false);
      expect(performance.now() - started).toBeLessThan(2000);
    } finally {
      await mock.setFault('none');
    }
  });
});
