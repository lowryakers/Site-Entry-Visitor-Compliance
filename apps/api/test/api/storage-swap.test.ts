// A checked file can never be swapped (decision 0058, December 13 fixes):
//   1. once verified and attached, the file is a copy under a new key, so a
//      second PUT with the original signed URL changes nothing staff download;
//   2. retry refuses an upload that is attached, verified, or submitted and
//      waiting to be attached; it only re-issues a PUT for an unsubmitted one;
//   3. the stored SHA-256 is the server's, worked out from the stored bytes,
//      even when the browser declares a wrong one;
//   4. a copy that fails leaves the upload pending, the verifier finishes it,
//      and a site that stops entry without a document still answers 503.
import { EntryConfig, SignInResponse, VisitSummaries, type SignInRequest } from '@app/shared';
import type { FastifyInstance } from 'fastify';
import type pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Database } from '../../src/db/database.ts';
import { buildServer } from '../../src/server.ts';
import { processDeletions, verifyPendingUploads } from '../../src/storage/jobs.ts';
import { s3Storage } from '../../src/storage/s3.ts';
import type { Storage } from '../../src/storage/types.ts';
import { nextIp, signUpAndSignIn, type SignedUp } from '../support/accounts.ts';
import { adminClient, runtimeDatabase } from '../support/db.ts';
import { fromOurSite } from '../support/http.ts';
import { closeOutbox } from '../support/outbox.ts';
import { settingsFor, startS3Mock, type S3Mock } from '../support/s3-mock.ts';
import { typeByKey, validSignIn } from '../support/sign-in.ts';
import { day, fileRequest, pdfOf, putTo, sha256, ticketFrom } from '../support/uploads.ts';

let db: Database;
let admin: pg.Client;
let mock: S3Mock;
let storage: Storage;
let app: FastifyInstance;
const quiet = { info: () => undefined, warn: () => undefined };
const jobLog = { ...quiet, error: () => undefined };

beforeAll(async () => {
  db = runtimeDatabase();
  admin = await adminClient();
  mock = await startS3Mock();
  storage = s3Storage(settingsFor(mock), quiet);
  app = await buildServer({
    db,
    logLevel: 'silent',
    allowDraftPacks: true,
    storage,
    documentsMaxPerDay: 300,
  });
});
afterAll(async () => {
  await app.close();
  await mock.close();
  await admin.end();
  await db.destroy();
  await closeOutbox();
});

const keyOf = (url: string) => new URL(url).pathname.split('/').slice(-2).join('/');

const entryTicket = (site: SignedUp, body: Buffer, over: object = {}) =>
  ticketFrom(app, `/api/entry/${site.entryToken}/uploads`, {
    kind: 'insurance',
    expiresOn: day(200),
    ...fileRequest(body),
    ...over,
  });

async function contractorSignsIn(site: SignedUp, documents: SignInRequest['documents']) {
  const config = EntryConfig.parse(
    (await app.inject({ method: 'GET', url: `/api/entry/${site.entryToken}` })).json(),
  );
  const request = validSignIn(typeByKey(config, 'contractor'), 'en', {
    firstName: 'Rosa',
    lastName: crypto.randomUUID().slice(0, 6),
  });
  return app.inject({
    method: 'POST',
    url: `/api/entry/${site.entryToken}/visits`,
    headers: fromOurSite,
    remoteAddress: nextIp(),
    payload: { ...request, documents },
  });
}

const onSite = async (site: SignedUp) =>
  VisitSummaries.parse(
    (
      await app.inject({
        method: 'GET',
        url: '/api/staff/on-site',
        headers: { cookie: site.cookie },
      })
    ).json(),
  );

/** What staff download for a document: the 302, followed to the bucket. */
async function staffDownload(site: SignedUp, documentId: string): Promise<Buffer> {
  const open = await app.inject({
    method: 'GET',
    url: `/api/staff/documents/${documentId}`,
    headers: { cookie: site.cookie },
  });
  expect(open.statusCode).toBe(302);
  const res = await fetch(String(open.headers.location));
  expect(res.status).toBe(200);
  return Buffer.from(await res.arrayBuffer());
}

const documentOf = async (uploadId: string) =>
  (
    await admin.query<{ id: string; storage_key: string; sha256: string }>(
      'SELECT d.id, d.storage_key, d.sha256 FROM documents d JOIN pending_uploads p ON p.document_id = d.id WHERE p.id = $1',
      [uploadId],
    )
  ).rows[0];

const retry = (site: SignedUp, uploadId: string) =>
  ticketFrom(app, `/api/entry/${site.entryToken}/uploads/retry`, { uploadId });

/** Another PDF of exactly the same size: what someone holding the URL might send. */
const swapFor = (original: Buffer) =>
  Buffer.concat([Buffer.from('%PDF-1.7\n%SWAPPED'), Buffer.alloc(original.length - 17, 0x41)]);

describe('1. a checked file cannot be swapped', () => {
  it('after attach, a second PUT with the original signed URL does not change what staff download', async () => {
    const site = await signUpAndSignIn(app);
    const file = pdfOf(6000);
    const { ticket } = await entryTicket(site, file);
    if (!ticket) throw new Error('no ticket');
    expect((await putTo(ticket, file)).status).toBe(200);
    const res = await contractorSignsIn(site, [{ kind: 'insurance', uploadId: ticket.uploadId }]);
    expect(SignInResponse.parse(res.json()).outcome).toBe('signed_in');
    const doc = await documentOf(ticket.uploadId);
    if (!doc) throw new Error('no document');
    // Kept under a new key of the same organization, never the uploaded one.
    expect(doc.storage_key).not.toBe(keyOf(ticket.url));
    expect(doc.storage_key.split('/')[0]).toBe(keyOf(ticket.url).split('/')[0]);
    // The uploaded object is listed for deletion in the same transaction.
    const queued = await admin.query('SELECT 1 FROM storage.deletions WHERE storage_key = $1', [
      keyOf(ticket.url),
    ]);
    expect(queued.rowCount).toBe(1);

    // The signed PUT still works for its 10 minutes: someone sends other bytes.
    const swapped = swapFor(file);
    expect(swapped.length).toBe(file.length);
    expect((await putTo(ticket, swapped)).status).toBe(200);
    const [visit] = await onSite(site);
    const documentId = visit?.documents[0]?.documentId ?? '';
    expect(documentId).toBe(doc.id);
    expect((await staffDownload(site, documentId)).equals(file)).toBe(true);

    // And once the deletion job runs, the uploaded object is gone; the copy stays.
    await processDeletions(db, storage, jobLog);
    expect(mock.objects.has(keyOf(ticket.url))).toBe(false);
    expect((await staffDownload(site, documentId)).equals(file)).toBe(true);
  });
});

describe('2. retry', () => {
  it('re-issues a PUT for an upload not yet submitted', async () => {
    const site = await signUpAndSignIn(app);
    const file = pdfOf();
    const { ticket } = await entryTicket(site, file);
    if (!ticket) throw new Error('no ticket');
    const again = await retry(site, ticket.uploadId);
    expect(again.res.statusCode).toBe(200);
    expect(keyOf(again.ticket?.url ?? '')).toBe(keyOf(ticket.url));
  });

  it('refuses an upload that is attached (verified)', async () => {
    const site = await signUpAndSignIn(app);
    const file = pdfOf();
    const { ticket } = await entryTicket(site, file);
    if (!ticket) throw new Error('no ticket');
    await putTo(ticket, file);
    await contractorSignsIn(site, [{ kind: 'insurance', uploadId: ticket.uploadId }]);
    expect(await documentOf(ticket.uploadId)).toBeDefined();
    expect((await retry(site, ticket.uploadId)).res.statusCode).toBe(400);
  });

  it('refuses an upload submitted with a sign-in and waiting to be attached', async () => {
    const site = await signUpAndSignIn(app);
    const file = pdfOf();
    const { ticket } = await entryTicket(site, file);
    if (!ticket) throw new Error('no ticket');
    // Never sent: the sign-in completes and the upload waits, linked to the visit.
    const res = await contractorSignsIn(site, [{ kind: 'insurance', uploadId: ticket.uploadId }]);
    const body = SignInResponse.parse(res.json());
    expect(body.outcome).toBe('signed_in');
    const { rows } = await admin.query<{ state: string; submitted_at: Date | null }>(
      'SELECT state, submitted_at FROM pending_uploads WHERE id = $1',
      [ticket.uploadId],
    );
    expect(rows[0]?.state).toBe('issued');
    expect(rows[0]?.submitted_at).not.toBeNull();
    expect((await retry(site, ticket.uploadId)).res.statusCode).toBe(400);
  });

  it('refuses a late document submitted by staff and waiting to be attached', async () => {
    const site = await signUpAndSignIn(app);
    await contractorSignsIn(site, []);
    const [visit] = await onSite(site);
    const base = `/api/staff/visits/${visit?.id ?? ''}/documents/insurance`;
    const file = pdfOf();
    const { ticket } = await ticketFrom(
      app,
      `${base}/uploads`,
      { expiresOn: day(100), ...fileRequest(file) },
      { cookie: site.cookie },
    );
    if (!ticket) throw new Error('no ticket');
    // Not sent yet, then attached: it stays linked, waiting.
    const attached = await app.inject({
      method: 'POST',
      url: `${base}?expiresOn=${day(100)}`,
      headers: { ...fromOurSite, cookie: site.cookie },
      payload: { uploadId: ticket.uploadId },
    });
    expect(attached.statusCode).toBe(200);
    const again = await ticketFrom(
      app,
      `${base}/uploads/retry`,
      { uploadId: ticket.uploadId },
      { cookie: site.cookie },
    );
    expect(again.res.statusCode).toBe(400);
  });
});

describe('3. the SHA-256 is the server’s', () => {
  it('stores the hash of the stored bytes even when the browser declares a wrong one', async () => {
    const site = await signUpAndSignIn(app);
    const file = pdfOf(7000);
    const wrong = sha256(Buffer.from('not the file'));
    const { ticket } = await entryTicket(site, file, { sha256: wrong });
    if (!ticket) throw new Error('no ticket');
    await putTo(ticket, file);
    const res = await contractorSignsIn(site, [{ kind: 'insurance', uploadId: ticket.uploadId }]);
    expect(SignInResponse.parse(res.json()).outcome).toBe('signed_in');
    const doc = await documentOf(ticket.uploadId);
    const stored = mock.objects.get(doc?.storage_key ?? '')?.body ?? Buffer.alloc(0);
    expect(doc?.sha256).toBe(sha256(stored));
    expect(doc?.sha256).toBe(sha256(file));
    expect(doc?.sha256).not.toBe(wrong);
  });
});

describe('4. a copy that fails', () => {
  it('leaves the upload pending; the verifier job completes it with a copy', async () => {
    const site = await signUpAndSignIn(app);
    const file = pdfOf(4500);
    const { ticket } = await entryTicket(site, file);
    if (!ticket) throw new Error('no ticket');
    await putTo(ticket, file);
    mock.failCopies(1_000);
    try {
      const res = await contractorSignsIn(site, [{ kind: 'insurance', uploadId: ticket.uploadId }]);
      const body = SignInResponse.parse(res.json());
      expect(body.outcome).toBe('signed_in');
      if (body.outcome === 'signed_in') expect(body.uploads[0]?.status).toBe('waiting');
    } finally {
      mock.failCopies(0);
    }
    // Pending, the old key kept, no document yet.
    const before = await admin.query<{ state: string; storage_key: string }>(
      'SELECT state, storage_key FROM pending_uploads WHERE id = $1',
      [ticket.uploadId],
    );
    expect(before.rows[0]?.state).toBe('issued');
    expect(before.rows[0]?.storage_key).toBe(keyOf(ticket.url));
    expect(await documentOf(ticket.uploadId)).toBeUndefined();

    // A fresh breaker (the failures above may have opened this one).
    const fresh = s3Storage(settingsFor(mock), quiet);
    await admin.query('UPDATE pending_uploads SET next_check_at = now() WHERE id = $1', [
      ticket.uploadId,
    ]);
    const { attached } = await verifyPendingUploads(db, fresh, jobLog);
    expect(attached).toBeGreaterThanOrEqual(1);
    const doc = await documentOf(ticket.uploadId);
    if (!doc) throw new Error('not attached');
    expect(doc.storage_key).not.toBe(keyOf(ticket.url));
    expect(doc.sha256).toBe(sha256(file));
    expect(mock.objects.get(doc.storage_key)?.body.equals(file)).toBe(true);
  });

  it('where the site stops entry without a document, a failed copy is still a clear 503', async () => {
    const site = await signUpAndSignIn(app);
    const settings = await app.inject({
      method: 'PUT',
      url: '/api/staff/settings',
      headers: { ...fromOurSite, cookie: site.cookie },
      payload: { expiredDocuments: 'block', retentionYears: 2 },
    });
    expect(settings.statusCode).toBe(200);
    const file = pdfOf();
    const { ticket } = await entryTicket(site, file);
    if (!ticket) throw new Error('no ticket');
    await putTo(ticket, file);
    mock.failCopies(1_000);
    try {
      const res = await contractorSignsIn(site, [{ kind: 'insurance', uploadId: ticket.uploadId }]);
      expect(res.statusCode).toBe(503);
      expect(res.headers['retry-after']).toBeDefined();
    } finally {
      mock.failCopies(0);
    }
    expect(await documentOf(ticket.uploadId)).toBeUndefined();
  });
});
