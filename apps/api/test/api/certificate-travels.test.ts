// A certificate that travels with the contractor (decision 0096): the phone
// keeps the file and re-sends it at another site through that site's normal
// upload. The server never links the two sites. Proved here from what is in
// the database, for every table, including tables added later: after the same
// file is given at site A and then at site B, no row of B holds any id, key or
// token of A's (and the other way round), and B's document is its own copy,
// under its own key, hashed by the server.
import { EntryConfig, SignInResponse, type SignInRequest } from '@app/shared';
import type { FastifyInstance } from 'fastify';
import type pg from 'pg';
import { afterAll, beforeAll, expect, it } from 'vitest';
import type { Database } from '../../src/db/database.ts';
import { buildServer } from '../../src/server.ts';
import { s3Storage } from '../../src/storage/s3.ts';
import { nextIp, signUpAndSignIn, type SignedUp } from '../support/accounts.ts';
import { adminClient, runtimeDatabase } from '../support/db.ts';
import { TENANT_KEY } from '../support/factories.ts';
import { fromOurSite } from '../support/http.ts';
import { isolatedDatabase } from '../support/isolated.ts';
import { closeOutbox } from '../support/outbox.ts';
import { settingsFor, startS3Mock, type S3Mock } from '../support/s3-mock.ts';
import { typeByKey, validSignIn } from '../support/sign-in.ts';
import { day, fileRequest, pdfOf, putTo, sha256, ticketFrom } from '../support/uploads.ts';

// Scans every row of two organizations: its own database, so no other file's
// rows are in play.
isolatedDatabase('certificate_travels');
let db: Database;
let admin: pg.Client;
let mock: S3Mock;
let app: FastifyInstance;
const quiet = { info: () => undefined, warn: () => undefined };

beforeAll(async () => {
  db = runtimeDatabase();
  admin = await adminClient();
  mock = await startS3Mock();
  app = await buildServer({
    db,
    logLevel: 'silent',
    allowDraftPacks: true,
    storage: s3Storage(settingsFor(mock), quiet),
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

const UUID = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/g;

const orgOf = async (site: SignedUp) => {
  const { rows } = await admin.query<{ org_id: string }>(
    'SELECT org_id FROM users WHERE email = $1',
    [site.email],
  );
  if (!rows[0]) throw new Error('no org');
  return rows[0].org_id;
};

/** Every row of every table that belongs to an organization, as text. */
async function rowsOf(orgId: string): Promise<{ table: string; text: string }[]> {
  const out: { table: string; text: string }[] = [];
  for (const [table, key] of Object.entries(TENANT_KEY)) {
    const { rows } = await admin.query<{ text: string }>(
      `SELECT row_to_json(t)::text AS text FROM ${table} t WHERE t.${key} = $1`,
      [orgId],
    );
    for (const r of rows) out.push({ table, text: r.text });
  }
  return out;
}

/** The contractor's phone: a ticket, the PUT, the sign-in, as the browser sends them. */
async function givesCertificate(site: SignedUp, file: Buffer, expiresOn: string) {
  const sent: unknown[] = [];
  const ticketBody = { kind: 'insurance', expiresOn, ...fileRequest(file) };
  sent.push(ticketBody);
  const { ticket } = await ticketFrom(app, `/api/entry/${site.entryToken}/uploads`, ticketBody);
  if (!ticket) throw new Error('no ticket');
  expect((await putTo(ticket, file)).status).toBe(200);
  const config = EntryConfig.parse(
    (await app.inject({ method: 'GET', url: `/api/entry/${site.entryToken}` })).json(),
  );
  const request: SignInRequest = {
    ...validSignIn(typeByKey(config, 'contractor'), 'en', { firstName: 'Rosa', lastName: 'Diaz' }),
    documents: [{ kind: 'insurance', uploadId: ticket.uploadId }],
  };
  sent.push(request);
  const res = await app.inject({
    method: 'POST',
    url: `/api/entry/${site.entryToken}/visits`,
    headers: fromOurSite,
    remoteAddress: nextIp(),
    payload: request,
  });
  expect(res.statusCode, res.body).toBe(200);
  const body = SignInResponse.parse(res.json());
  if (body.outcome !== 'signed_in') throw new Error(body.outcome);
  return { ticket, body, sent, config };
}

it('the same certificate at two sites: two copies, and nothing on the server links them', async () => {
  const a = await signUpAndSignIn(app);
  const b = await signUpAndSignIn(app);
  const [orgA, orgB] = [await orgOf(a), await orgOf(b)];
  expect(orgA).not.toBe(orgB);
  // The entry page says the site's own zone, for the phone to count expiry by.
  const file = pdfOf(40_000);
  const expiresOn = day(120);
  const atA = await givesCertificate(a, file, expiresOn);
  expect(atA.config.site.timezone).toMatch(/^[A-Za-z_]+\/[A-Za-z_]+$|^UTC$/);
  // At B the phone sends the same bytes and date, and nothing else of A's.
  const atB = await givesCertificate(b, file, expiresOn);

  const fromA = [
    a.entryToken,
    atA.ticket.uploadId,
    atA.body.passToken,
    ...(atA.body.returningToken ? [atA.body.returningToken] : []),
    ...atA.body.documents.map((d) => d.token),
  ];
  // What the phone sent to B carries none of A's tokens or ids.
  const sentToB = JSON.stringify(atB.sent);
  for (const v of fromA) expect(sentToB).not.toContain(v);

  // B's document is its own copy: its own row, its own key under B, hashed by the server.
  const docs = await admin.query<{ org_id: string; storage_key: string; sha256: string }>(
    `SELECT org_id, storage_key, sha256 FROM documents WHERE org_id = ANY($1) ORDER BY org_id`,
    [[orgA, orgB]],
  );
  expect(docs.rows).toHaveLength(2);
  const [docA, docB] = [orgA, orgB].map((o) => docs.rows.find((r) => r.org_id === o));
  expect(docB?.storage_key.startsWith(`${orgB}/`)).toBe(true);
  expect(docA?.storage_key.startsWith(`${orgA}/`)).toBe(true);
  expect(docB?.storage_key).not.toBe(docA?.storage_key);
  expect(docB?.sha256).toBe(sha256(file));

  // Every row of every table: nothing of one organization in the other's.
  // The only thing the two have in common is the file's own SHA-256, which
  // each site's server computed for itself from the bytes it received.
  const rowsA = await rowsOf(orgA);
  const rowsB = await rowsOf(orgB);
  expect(rowsB.some((r) => r.table === 'documents')).toBe(true);
  expect(rowsB.some((r) => r.table === 'pending_uploads')).toBe(true);
  const idsOf = (rows: { text: string }[], own: string) =>
    new Set(rows.flatMap((r) => r.text.match(UUID) ?? []).filter((id) => id !== own));
  const idsA = idsOf(rowsA, orgA);
  const idsB = idsOf(rowsB, orgB);
  const leaks = (rows: { table: string; text: string }[], foreign: Iterable<string>) => {
    const found: string[] = [];
    for (const v of foreign)
      for (const r of rows) if (r.text.includes(v)) found.push(`${r.table}: ${v}`);
    return found;
  };
  expect(leaks(rowsB, [orgA, ...idsA, ...fromA])).toEqual([]);
  expect(leaks(rowsA, [orgB, ...idsB])).toEqual([]);
  // The scan saw the upload's own ids, so an id copied across would have been caught.
  expect(idsA.has(atA.ticket.uploadId)).toBe(true);
});
