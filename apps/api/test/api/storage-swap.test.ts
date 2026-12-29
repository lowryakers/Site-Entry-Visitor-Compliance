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
import { withTenant } from '../../src/db/tenant.ts';
import { lockOpenUpload } from '../../src/domain/uploads.ts';
import { processDeletions, verifyPendingUploads } from '../../src/storage/jobs.ts';
import { s3Storage } from '../../src/storage/s3.ts';
import type { Storage } from '../../src/storage/types.ts';
import { nextIp, signUpAndSignIn, type SignedUp } from '../support/accounts.ts';
import { adminClient, runtimeDatabase } from '../support/db.ts';
import { fromOurSite } from '../support/http.ts';
import { isolatedDatabase } from '../support/isolated.ts';
import { closeOutbox } from '../support/outbox.ts';
import { settingsFor, startS3Mock, type S3Mock } from '../support/s3-mock.ts';
import { typeByKey, validSignIn } from '../support/sign-in.ts';
import { day, fileRequest, pdfOf, putTo, sha256, ticketFrom } from '../support/uploads.ts';

// The verifier works across every organization: with the shared database,
// another file's verifier (its own bucket) would claim this file's uploads.
isolatedDatabase('storage_swap');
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

describe('5. retry from the pass after sign-in (Lowry, December 13)', () => {
  /** A visitor signs in naming an upload that never arrived: it waits, linked to the visit. */
  async function waitingVisit(site: SignedUp, file = pdfOf(5200)) {
    const { ticket } = await entryTicket(site, file);
    if (!ticket) throw new Error('no ticket');
    const res = await contractorSignsIn(site, [{ kind: 'insurance', uploadId: ticket.uploadId }]);
    const body = SignInResponse.parse(res.json());
    if (body.outcome !== 'signed_in') throw new Error('not signed in');
    expect(body.uploads[0]?.status).toBe('waiting');
    return { ticket, passToken: body.passToken, file };
  }
  const passRetry = (site: SignedUp, passToken: string, uploadId: string) =>
    ticketFrom(app, `/api/entry/${site.entryToken}/passes/${passToken}/uploads/retry`, {
      uploadId,
    });
  const slotKey = async (uploadId: string) =>
    (
      await admin.query<{ storage_key: string }>(
        'SELECT storage_key FROM pending_uploads WHERE id = $1',
        [uploadId],
      )
    ).rows[0]?.storage_key;
  const verifyNow = async (uploadId: string) => {
    await admin.query('UPDATE pending_uploads SET next_check_at = now() WHERE id = $1', [uploadId]);
    return verifyPendingUploads(db, s3Storage(settingsFor(mock), quiet), jobLog);
  };

  it('a retry while pending succeeds, with a new key; the old one is superseded and listed for deletion', async () => {
    const site = await signUpAndSignIn(app);
    const { ticket, passToken } = await waitingVisit(site);
    const again = await passRetry(site, passToken, ticket.uploadId);
    expect(again.res.statusCode).toBe(200);
    expect(again.ticket?.uploadId).toBe(ticket.uploadId);
    const fresh = keyOf(again.ticket?.url ?? '');
    expect(fresh).not.toBe(keyOf(ticket.url));
    expect(fresh.split('/')[0]).toBe(keyOf(ticket.url).split('/')[0]);
    expect(await slotKey(ticket.uploadId)).toBe(fresh);
    const queued = await admin.query('SELECT 1 FROM storage.deletions WHERE storage_key = $1', [
      keyOf(ticket.url),
    ]);
    expect(queued.rowCount).toBe(1);
  });

  it('a PUT to the superseded key does not change what staff download', async () => {
    const site = await signUpAndSignIn(app);
    const { ticket, passToken, file } = await waitingVisit(site);
    const again = await passRetry(site, passToken, ticket.uploadId);
    if (!again.ticket) throw new Error('no retry ticket');
    // The real file to the new key; other bytes to the old one, still signed.
    expect((await putTo(again.ticket, file)).status).toBe(200);
    expect((await putTo(ticket, swapFor(file))).status).toBe(200);
    expect((await verifyNow(ticket.uploadId)).attached).toBeGreaterThanOrEqual(1);
    const [visit] = await onSite(site);
    const documentId = visit?.documents[0]?.documentId ?? '';
    expect((await staffDownload(site, documentId)).equals(file)).toBe(true);
  });

  it('two retries at once: only the newest key is ever confirmed', async () => {
    const site = await signUpAndSignIn(app);
    const { ticket, passToken, file } = await waitingVisit(site);
    const [a, b] = await Promise.all([
      passRetry(site, passToken, ticket.uploadId),
      passRetry(site, passToken, ticket.uploadId),
    ]);
    if (!a.ticket || !b.ticket) throw new Error('no tickets');
    const newest = await slotKey(ticket.uploadId);
    const [winner, loser] =
      keyOf(a.ticket.url) === newest ? [a.ticket, b.ticket] : [b.ticket, a.ticket];
    expect(keyOf(winner.url)).toBe(newest);
    await putTo(winner, file);
    await putTo(loser, swapFor(file));
    await verifyNow(ticket.uploadId);
    const doc = await documentOf(ticket.uploadId);
    expect(mock.objects.get(doc?.storage_key ?? '')?.body.equals(file)).toBe(true);
  });

  it('a confirm that checked the superseded key records nothing: only the newest key attaches', async () => {
    const site = await signUpAndSignIn(app);
    const { ticket, passToken } = await waitingVisit(site);
    const stale = keyOf(ticket.url);
    const orgId =
      (
        await admin.query<{ org_id: string }>('SELECT org_id FROM pending_uploads WHERE id = $1', [
          ticket.uploadId,
        ])
      ).rows[0]?.org_id ?? '';
    // A confirm began on the old key; the visitor retried meanwhile.
    expect((await passRetry(site, passToken, ticket.uploadId)).res.statusCode).toBe(200);
    await expect(
      withTenant(db, orgId, (tx) => lockOpenUpload(tx, ticket.uploadId, stale)),
    ).rejects.toThrow(/already used/);
    // The newest key still attaches.
    const fresh = (await slotKey(ticket.uploadId)) ?? '';
    await expect(
      withTenant(db, orgId, (tx) => lockOpenUpload(tx, ticket.uploadId, fresh)),
    ).resolves.toBeUndefined();
  });

  it('a retry once the file is received answers 409 with "already received"', async () => {
    const site = await signUpAndSignIn(app);
    const { ticket, passToken, file } = await waitingVisit(site);
    await putTo(ticket, file);
    await verifyNow(ticket.uploadId);
    expect(await documentOf(ticket.uploadId)).toBeDefined();
    const again = await passRetry(site, passToken, ticket.uploadId);
    expect(again.res.statusCode).toBe(409);
    expect(again.res.json<{ error: { code: string; message: string } }>().error).toMatchObject({
      code: 'upload_received',
      message: 'This file was already received.',
    });
  });

  it("a retry from another visit's pass is refused, and staff cannot use the pass route", async () => {
    const site = await signUpAndSignIn(app);
    const first = await waitingVisit(site);
    const second = await waitingVisit(site);
    expect((await passRetry(site, second.passToken, first.ticket.uploadId)).res.statusCode).toBe(
      404,
    );
    // No such pass here: 410, as an ended one (decision 0130).
    expect(
      (await passRetry(site, 'not-a-pass-token-at-all', first.ticket.uploadId)).res.statusCode,
    ).toBe(410);
    // Another site's pass, even with a real upload id.
    const other = await signUpAndSignIn(app);
    const theirs = await waitingVisit(other);
    expect((await passRetry(site, theirs.passToken, first.ticket.uploadId)).res.statusCode).toBe(
      410,
    );
    // Nothing moved for the first visit.
    expect(await slotKey(first.ticket.uploadId)).toBe(keyOf(first.ticket.url));
  });

  it('at most 5 retries a visit in an hour', async () => {
    const site = await signUpAndSignIn(app);
    const { ticket, passToken } = await waitingVisit(site);
    for (let i = 0; i < 5; i++)
      expect(
        (await passRetry(site, passToken, ticket.uploadId)).res.statusCode,
        `retry ${String(i + 1)}`,
      ).toBe(200);
    const sixth = await passRetry(site, passToken, ticket.uploadId);
    expect(sixth.res.statusCode).toBe(429);
    // An hour on, it may try again.
    await admin.query(
      "UPDATE pending_uploads SET retry_window_started_at = now() - interval '61 minutes' WHERE id = $1",
      [ticket.uploadId],
    );
    expect((await passRetry(site, passToken, ticket.uploadId)).res.statusCode).toBe(200);
  });
  it('a check of a superseded key never fails the slot: the newest key waits, then attaches', async () => {
    const site = await signUpAndSignIn(app);
    const { ticket, passToken, file } = await waitingVisit(site);
    const k1 = keyOf(ticket.url);
    // K1 holds bytes that fail the check: a cut-off send, or the old signed PUT reused.
    const bad = Buffer.concat([Buffer.from('<html>'), Buffer.alloc(file.length - 6, 0x20)]);
    expect((await putTo(ticket, bad)).status).toBe(200);
    // The verifier reads the slot (K1); just as it checks K1, the visitor
    // retries from the pass and the slot moves to K2.
    const real = s3Storage(settingsFor(mock), quiet);
    const raced: { ticket: Awaited<ReturnType<typeof passRetry>>['ticket'] } = { ticket: null };
    const racing: Storage = {
      ...real,
      head: async (key) => {
        if (key === k1 && !raced.ticket)
          raced.ticket = (await passRetry(site, passToken, ticket.uploadId)).ticket;
        return real.head(key);
      },
    };
    await admin.query('UPDATE pending_uploads SET next_check_at = now() WHERE id = $1', [
      ticket.uploadId,
    ]);
    const run = await verifyPendingUploads(db, racing, jobLog);
    const k2Ticket = raced.ticket;
    if (!k2Ticket) throw new Error('the retry did not happen during the check');
    const k2 = keyOf(k2Ticket.url);
    expect(k2).not.toBe(k1);
    expect(run).toMatchObject({ refused: 0, attached: 0 });
    expect(run.waiting).toBeGreaterThanOrEqual(1);
    // Still open, with K2; K1's bad object deleted, nothing written to K2.
    const { rows } = await admin.query<{ state: string; storage_key: string }>(
      'SELECT state, storage_key FROM pending_uploads WHERE id = $1',
      [ticket.uploadId],
    );
    expect(rows[0]).toEqual({ state: 'issued', storage_key: k2 });
    expect(mock.objects.has(k1)).toBe(false);
    expect(await documentOf(ticket.uploadId)).toBeUndefined();
    // The real file to K2: the next run attaches it, and staff download it.
    expect((await putTo(k2Ticket, file)).status).toBe(200);
    expect((await verifyNow(ticket.uploadId)).attached).toBeGreaterThanOrEqual(1);
    const [visit] = await onSite(site);
    const documentId = visit?.documents[0]?.documentId ?? '';
    expect((await staffDownload(site, documentId)).equals(file)).toBe(true);
    // And Retry from the pass now says it was received.
    expect((await passRetry(site, passToken, ticket.uploadId)).res.statusCode).toBe(409);
  });

  it('refusing the current (newest) key still fails the slot and deletes that object', async () => {
    const site = await signUpAndSignIn(app);
    const { ticket, passToken, file } = await waitingVisit(site);
    const again = await passRetry(site, passToken, ticket.uploadId);
    if (!again.ticket) throw new Error('no retry ticket');
    const newest = keyOf(again.ticket.url);
    const bad = Buffer.concat([Buffer.from('<html>'), Buffer.alloc(file.length - 6, 0x20)]);
    expect((await putTo(again.ticket, bad)).status).toBe(200);
    expect(mock.objects.has(newest)).toBe(true);
    const run = await verifyNow(ticket.uploadId);
    expect(run.refused).toBeGreaterThanOrEqual(1);
    const { rows } = await admin.query<{ state: string }>(
      'SELECT state FROM pending_uploads WHERE id = $1',
      [ticket.uploadId],
    );
    expect(rows[0]?.state).toBe('failed');
    expect(mock.objects.has(newest)).toBe(false);
    expect(await documentOf(ticket.uploadId)).toBeUndefined();
  });
});
