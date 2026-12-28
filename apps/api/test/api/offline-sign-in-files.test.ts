// A document that reached the bucket before a kiosk lost its signal (decision
// 0090): the tablet keeps the sign-in with the file's upload id, and the
// server attaches that file when the sign-in arrives, once, after checking it
// is this site's and attached to nothing else. What is stored is the server's
// own copy and hash (decision 0058), never what the tablet declared.
import { randomBytes, randomUUID } from 'node:crypto';
import {
  EntryConfig,
  isScreeningQuestion,
  OfflineBatchResponse,
  type EntryVisitorType,
  type OfflineSignInRequest,
  type Pack,
} from '@app/shared';
import type { FastifyInstance } from 'fastify';
import type pg from 'pg';
import { afterAll, beforeAll, expect, it } from 'vitest';
import type { Database } from '../../src/db/database.ts';
import { withTenant } from '../../src/db/tenant.ts';
import { createCustomer, type CreatedCustomer } from '../../src/domain/setup.ts';
import { hashToken } from '../../src/domain/tokens.ts';
import { loadPacks } from '../../src/packs/catalog.ts';
import { buildServer } from '../../src/server.ts';
import { s3Storage } from '../../src/storage/s3.ts';
import { processDeletions, verifyPendingUploads } from '../../src/storage/jobs.ts';
import type { Storage } from '../../src/storage/types.ts';
import { nextIp } from '../support/accounts.ts';
import { adminClient, runtimeDatabase } from '../support/db.ts';
import { fromOurSite } from '../support/http.ts';
import { isolatedDatabase } from '../support/isolated.ts';
import { closeOutbox } from '../support/outbox.ts';
import { settingsFor, startS3Mock, type S3Mock } from '../support/s3-mock.ts';
import { answersFor, validSignIn } from '../support/sign-in.ts';
import { day, fileRequest, pdfOf, putTo, sha256, ticketFrom } from '../support/uploads.ts';

// The upload sweep below runs across every site (#134).
isolatedDatabase('offline_sign_in_files');

const pack = loadPacks().get('food_plant') as Pack;
let db: Database;
let admin: pg.Client;
let mock: S3Mock;
let storage: Storage;
let app: FastifyInstance;
const quiet = { info: () => undefined, warn: () => undefined };

beforeAll(async () => {
  db = runtimeDatabase();
  admin = await adminClient();
  mock = await startS3Mock();
  storage = s3Storage(settingsFor(mock), quiet);
  app = await buildServer({ db, logLevel: 'silent', storage, documentsMaxPerDay: 300 });
});
afterAll(async () => {
  await app.close();
  await mock.close();
  await admin.end();
  await db.destroy();
  await closeOutbox();
});

interface Kiosk {
  customer: CreatedCustomer;
  token: string;
  type: EntryVisitorType;
}

async function newKiosk(): Promise<Kiosk> {
  const customer = await createCustomer(db, {
    organizationName: 'Acme Foods',
    locationName: 'Plant 1',
    timezone: 'America/Denver',
    pack,
  });
  const token = `kiosk_files_${randomUUID().replace(/-/g, '').slice(0, 16)}`;
  await withTenant(db, customer.orgId, (tx) =>
    tx
      .insertInto('entry_points')
      .values({
        org_id: customer.orgId,
        location_id: customer.locationId,
        kind: 'kiosk',
        label: 'Gate tablet',
        token,
        token_hash: hashToken(token),
      })
      .execute(),
  );
  const res = await app.inject({
    method: 'GET',
    url: `/api/entry/${token}`,
    remoteAddress: nextIp(),
  });
  const type = EntryConfig.parse(res.json()).visitorTypes.find((t) =>
    t.documents.includes('insurance'),
  );
  if (!type) throw new Error('food_plant has no type that asks for insurance');
  return { customer, token, type };
}

/** The file on its way to the bucket, from the tablet, while it still has signal. */
async function uploaded(k: Kiosk, body = pdfOf()) {
  const { ticket } = await ticketFrom(app, `/api/entry/${k.token}/uploads`, {
    kind: 'insurance',
    expiresOn: day(200),
    ...fileRequest(body),
  });
  if (!ticket) throw new Error('no ticket');
  expect((await putTo(ticket, body)).status).toBe(200);
  return ticket.uploadId;
}

function kept(k: Kiosk, uploadId: string, name = 'Ana'): OfflineSignInRequest {
  const online = validSignIn(k.type, 'en', { firstName: name, lastName: 'Gate' });
  const screening = new Set(k.type.questions.filter(isScreeningQuestion).map((q) => q.key));
  return {
    visitorTypeId: online.visitorTypeId,
    language: 'en',
    person: online.person,
    answers: Object.fromEntries(
      Object.entries(answersFor(k.type)).filter(([key]) => !screening.has(key)),
    ),
    signatures: online.signatures,
    clientId: randomUUID(),
    recordedAt: new Date(Date.now() - 60_000).toISOString(),
    sentAt: new Date().toISOString(),
    screening: 'passed',
    documents: [{ kind: 'insurance', uploadId }],
  };
}

async function send(k: Kiosk, signIns: OfflineSignInRequest[]) {
  const res = await app.inject({
    method: 'POST',
    headers: fromOurSite,
    url: `/api/entry/${k.token}/offline-visits`,
    payload: { signIns },
    remoteAddress: nextIp(),
  });
  expect(res.statusCode).toBe(200);
  return OfflineBatchResponse.parse(res.json()).results;
}

const filesOf = (k: Kiosk) =>
  withTenant(db, k.customer.orgId, async (tx) => ({
    visits: await tx.selectFrom('visits').select('id').execute(),
    documents: await tx.selectFrom('documents').select(['id', 'sha256', 'kind']).execute(),
    links: await tx.selectFrom('visit_documents').select(['visit_id', 'document_id']).execute(),
  }));

it('the signal drops after the file reached the bucket: sent twice, the visit has the file once', async () => {
  const k = await newKiosk();
  const body = pdfOf(6000);
  const uploadId = await uploaded(k, body);
  // Hours pass with no signal; the bucket's sweep runs meanwhile. A kiosk's
  // file is held as long as the tablet keeps the sign-in, not 15 minutes.
  await admin.query(
    `UPDATE pending_uploads SET created_at = created_at - interval '3 hours',
            expires_at = expires_at - interval '3 hours' WHERE id = $1`,
    [uploadId],
  );
  await verifyPendingUploads(db, storage, { ...quiet, error: () => undefined });

  const one = kept(k, uploadId);
  // Its answer is lost, so the tablet sends it again, and again at once.
  expect(await send(k, [one])).toEqual([expect.objectContaining({ outcome: 'signed_in' })]);
  const again = await Promise.all([send(k, [one]), send(k, [one])]);
  expect(again.flat()).toEqual([
    expect.objectContaining({ outcome: 'signed_in' }),
    expect.objectContaining({ outcome: 'signed_in' }),
  ]);

  const { visits, documents, links } = await filesOf(k);
  expect(visits).toHaveLength(1);
  expect(documents).toHaveLength(1);
  expect(links).toEqual([{ visit_id: visits[0]?.id, document_id: documents[0]?.id }]);
  // The server's hash of the copy it checked: the file's own bytes.
  expect(documents[0]?.sha256).toBe(sha256(body));
});

it('the first send given up and sent again while it is still being stored: one visit, and both answers say signed in', async () => {
  // Decision 0120: a send the tablet gave up may still be stored by the
  // server while the next one is on its way. Whichever stores it first, the
  // other must answer from that visit, never refuse it because its file is
  // now attached to it. Twelve kiosks, the second send a little later each
  // time, so it meets the first at every step of storing it.
  const kiosks = await Promise.all(Array.from({ length: 12 }, () => newKiosk()));
  const sent = await Promise.all(
    kiosks.map(async (k, i) => {
      const one = kept(k, await uploaded(k, pdfOf(6000)));
      const later = new Promise<void>((resolve) => setTimeout(resolve, i * 4));
      return {
        k,
        results: await Promise.all([send(k, [one]), later.then(() => send(k, [one]))]),
      };
    }),
  );
  // A file the bucket had not confirmed yet is finished by the usual check.
  await verifyPendingUploads(db, storage, { ...quiet, error: () => undefined });
  for (const { k, results } of sent) {
    expect(results.flat()).toEqual([
      expect.objectContaining({ outcome: 'signed_in' }),
      expect.objectContaining({ outcome: 'signed_in' }),
    ]);
    const { visits, documents, links } = await filesOf(k);
    expect(visits).toHaveLength(1);
    expect(documents).toHaveLength(1);
    expect(links).toEqual([{ visit_id: visits[0]?.id, document_id: documents[0]?.id }]);
  }
});

it('an upload attached to another sign-in, or another site’s, is refused', async () => {
  const k = await newKiosk();
  const other = await newKiosk();
  const uploadId = await uploaded(k);
  expect(await send(k, [kept(k, uploadId, 'Ana')])).toEqual([
    expect.objectContaining({ outcome: 'signed_in' }),
  ]);
  // A second sign-in naming the same file.
  const [twice] = await send(k, [kept(k, uploadId, 'Bo')]);
  expect(twice).toMatchObject({ error: { code: 'invalid_request' } });
  // Another site's tablet naming this site's file.
  const theirs = await uploaded(k);
  const [elsewhere] = await send(other, [{ ...kept(other, theirs, 'Cy') }]);
  expect(elsewhere).toMatchObject({ error: { code: 'invalid_request' } });
  expect((await filesOf(k)).documents).toHaveLength(1);
  expect((await filesOf(other)).documents).toHaveLength(0);
});

it('a QR poster’s upload is held as long as a phone keeps its sign-in, as a kiosk’s is', async () => {
  // A visitor's own phone keeps a sign-in with no signal too (decision 0094),
  // for the same 7 days, and it may name a file that reached the bucket.
  const k = await newKiosk();
  const { ticket } = await ticketFrom(app, `/api/entry/${k.customer.entryToken}/uploads`, {
    kind: 'insurance',
    expiresOn: day(200),
    ...fileRequest(pdfOf()),
  });
  const kiosk = await uploaded(k);
  const { rows } = await admin.query<{ id: string; minutes: number }>(
    `SELECT id, extract(epoch FROM expires_at - created_at) / 60 AS minutes
       FROM pending_uploads WHERE id = ANY($1)`,
    [[ticket?.uploadId, kiosk]],
  );
  const minutes = (id: string | undefined) => Number(rows.find((r) => r.id === id)?.minutes);
  expect(minutes(ticket?.uploadId)).toBeCloseTo(7 * 24 * 60, 0);
  expect(minutes(kiosk)).toBeCloseTo(7 * 24 * 60, 0);
});

it('a phone’s kept sign-in naming an upload past its hold is stored, document missing', async () => {
  // Decision 0090, "The person is already inside": a file whose hold ran out
  // before the sign-in arrived is left out, as one the bucket refuses; the
  // sign-in is never refused for it. Swept already, or about to be.
  const k = await newKiosk();
  const phone = { ...k, token: k.customer.entryToken };
  const swept = await uploaded(phone);
  const lapsed = await uploaded(phone);
  await admin.query(
    `UPDATE pending_uploads SET created_at = created_at - interval '8 days',
            expires_at = now() - interval '1 hour' WHERE id = ANY($1)`,
    [[swept, lapsed]],
  );
  await verifyPendingUploads(db, storage, { ...quiet, error: () => undefined });
  await admin.query(
    `UPDATE pending_uploads SET state = 'uploaded', settled_at = NULL WHERE id = $1`,
    [lapsed],
  );
  const states = await admin.query<{ id: string; state: string }>(
    `SELECT id, state FROM pending_uploads WHERE id = ANY($1)`,
    [[swept, lapsed]],
  );
  expect(Object.fromEntries(states.rows.map((r) => [r.id, r.state]))).toEqual({
    [swept]: 'expired',
    [lapsed]: 'uploaded',
  });

  const signIns = [swept, lapsed].map((id, i) => ({
    ...kept(phone, id, `Ana${String(i)}`),
    passToken: randomBytes(24).toString('base64url'),
  }));
  expect(await send(phone, signIns)).toEqual([
    expect.objectContaining({ outcome: 'signed_in' }),
    expect.objectContaining({ outcome: 'signed_in' }),
  ]);
  const stored = await withTenant(db, k.customer.orgId, async (tx) => ({
    visits: await tx.selectFrom('visits').select('documents_required').execute(),
    documents: await tx.selectFrom('documents').select('id').execute(),
    links: await tx.selectFrom('visit_documents').select('visit_id').execute(),
  }));
  // Both visits stored, each asked for insurance and has none on file.
  expect(stored.visits).toEqual([
    { documents_required: expect.arrayContaining(['insurance']) as unknown },
    { documents_required: expect.arrayContaining(['insurance']) as unknown },
  ]);
  expect(stored.documents).toEqual([]);
  expect(stored.links).toEqual([]);
  // Neither file was attached by the late sign-in.
  const after = await admin.query<{ visit_id: string | null }>(
    `SELECT visit_id FROM pending_uploads WHERE id = ANY($1)`,
    [[swept, lapsed]],
  );
  expect(after.rows).toEqual([{ visit_id: null }, { visit_id: null }]);
});

it('a kiosk file never sent with a sign-in is deleted from the bucket once its 7-day hold is over', async () => {
  const k = await newKiosk();
  const uploadId = await uploaded(k);
  const { rows } = await admin.query<{ storage_key: string }>(
    `SELECT storage_key FROM pending_uploads WHERE id = $1`,
    [uploadId],
  );
  const key = rows[0]?.storage_key ?? '';
  expect(mock.objects.has(key)).toBe(true);
  const log = { ...quiet, error: () => undefined };

  // Six days on, still held: the tablet may yet send the sign-in.
  await admin.query(
    `UPDATE pending_uploads SET created_at = created_at - interval '6 days',
            expires_at = expires_at - interval '6 days' WHERE id = $1`,
    [uploadId],
  );
  await verifyPendingUploads(db, storage, log);
  await processDeletions(db, storage, log);
  expect(mock.objects.has(key)).toBe(true);

  // Past the hold: swept, listed for deletion, and gone from the bucket itself.
  await admin.query(
    `UPDATE pending_uploads SET created_at = created_at - interval '1 day 1 hour',
            expires_at = expires_at - interval '1 day 1 hour' WHERE id = $1`,
    [uploadId],
  );
  await verifyPendingUploads(db, storage, log);
  await processDeletions(db, storage, log);
  const { rows: after } = await admin.query<{ state: string }>(
    `SELECT state FROM pending_uploads WHERE id = $1`,
    [uploadId],
  );
  expect(after[0]?.state).toBe('expired');
  expect(mock.objects.has(key)).toBe(false);
});
