// A bill of lading the background verifier attached first (the iPhone job on
// main, after #111). A booking's upload names its booking from the moment it
// is issued, so the verifier, which runs every minute, may check and attach it
// between the carrier's PUT and the page's own attach. The page's attach must
// then answer with the file, as if it had attached it, not "already used":
// the carrier saw an error and no file, though the booking had it.
//
// In a database of its own: the verifier works across every organization.
import { DetailsView, ScheduleSettings, type ScheduleSettingsUpdate } from '@app/shared';
import type { FastifyInstance } from 'fastify';
import type pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Database } from '../../src/db/database.ts';
import { verifyPendingUploads } from '../../src/storage/jobs.ts';
import { s3Storage } from '../../src/storage/s3.ts';
import type { Storage } from '../../src/storage/types.ts';
import { buildServer } from '../../src/server.ts';
import { nextIp, signUpAndSignIn } from '../support/accounts.ts';
import { adminClient, runtimeDatabase } from '../support/db.ts';
import { fromOurSite } from '../support/http.ts';
import { isolatedDatabase } from '../support/isolated.ts';
import { closeOutbox } from '../support/outbox.ts';
import { settingsFor, startS3Mock, type S3Mock } from '../support/s3-mock.ts';
import { fileRequest, pdfOf, putTo, ticketFrom } from '../support/uploads.ts';

isolatedDatabase('bol_verifier_race');

let db: Database;
let admin: pg.Client;
let mock: S3Mock;
let storage: Storage;
let app: FastifyInstance;
const quiet = { info: () => undefined, warn: () => undefined, error: () => undefined };

beforeAll(async () => {
  db = runtimeDatabase();
  admin = await adminClient();
  mock = await startS3Mock();
  storage = s3Storage(settingsFor(mock), quiet);
  app = await buildServer({ db, logLevel: 'silent', storage, schedulingEnabled: true });
}, 60_000);
afterAll(async () => {
  await app.close();
  await mock.close();
  await admin.end();
  await db.destroy();
  await closeOutbox();
});

const OPEN_ALWAYS: ScheduleSettingsUpdate = {
  enabled: true,
  doors: 1,
  hours: Array.from({ length: 7 }, () => ({ open: '00:00', close: '23:59' })),
  minutes: { delivery: 60, pickup: 60, visit: 30 },
  minNoticeMinutes: 0,
  requireApproval: false,
  address: null,
  instructions: null,
};

async function aBookingDetailsToken(): Promise<string> {
  const site = await signUpAndSignIn(app);
  const settings = await app.inject({
    method: 'PUT',
    url: '/api/staff/schedule/settings',
    headers: { ...fromOurSite, cookie: site.cookie },
    payload: OPEN_ALWAYS,
  });
  const page = ScheduleSettings.parse(settings.json()).bookingUrl.split('/').at(-1) ?? '';
  const slots = await app.inject({ method: 'GET', url: `/api/book/${page}/slots?kind=delivery` });
  const startsAt = slots
    .json<{ days: { slots: { startsAt: string }[] }[] }>()
    .days.flatMap((d) => d.slots)
    .at(-1)?.startsAt;
  const made = await app.inject({
    method: 'POST',
    url: `/api/book/${page}/bookings`,
    headers: fromOurSite,
    remoteAddress: nextIp(),
    payload: {
      kind: 'delivery',
      startsAt,
      name: 'Sam Carrier',
      company: 'Acme Freight',
      email: `booker-${crypto.randomUUID().slice(0, 6)}@example.com`,
      language: 'en',
    },
  });
  if (made.statusCode !== 200) throw new Error(`book: ${made.body}`);
  return made.json<{ detailsToken: string }>().detailsToken;
}

/** Ticket and PUT, as the carrier's page does; the upload's id. */
async function sent(details: string): Promise<string> {
  const file = pdfOf(20_000);
  const { ticket } = await ticketFrom(
    app,
    `/api/bookings/details/${details}/bol/uploads`,
    fileRequest(file),
  );
  if (!ticket) throw new Error('no ticket');
  expect((await putTo(ticket, file)).status).toBe(200);
  return ticket.uploadId;
}

const attach = (details: string, uploadId: string) =>
  app.inject({
    method: 'POST',
    url: `/api/bookings/details/${details}/bol`,
    headers: fromOurSite,
    remoteAddress: nextIp(),
    payload: { uploadId },
  });

const bookingFiles = async () =>
  Number((await admin.query<{ n: string }>('SELECT count(*) AS n FROM booking_files')).rows[0]?.n);

describe('the verifier attached the bill of lading before the page did', () => {
  it('the page still gets the file, once, not an error', async () => {
    const details = await aBookingDetailsToken();
    const uploadId = await sent(details);
    const before = await bookingFiles();
    // The minute's run reaches it first.
    const run = await verifyPendingUploads(db, storage, quiet);
    expect(run.attached).toBe(1);
    const res = await attach(details, uploadId);
    expect(res.statusCode, res.body).toBe(200);
    const view = DetailsView.parse(res.json());
    expect(view.files).toHaveLength(1);
    expect(view.pendingFiles).toEqual([]);
    expect(await bookingFiles()).toBe(before + 1);
  });

  it('at the same moment as the page: one file, and the page gets it', async () => {
    const details = await aBookingDetailsToken();
    const uploadId = await sent(details);
    const before = await bookingFiles();
    const [res] = await Promise.all([
      attach(details, uploadId),
      verifyPendingUploads(db, storage, quiet),
    ]);
    expect(res.statusCode, res.body).toBe(200);
    expect(DetailsView.parse(res.json()).files).toHaveLength(1);
    expect(await bookingFiles()).toBe(before + 1);
  });

  it('another booking’s upload, or one never sent, is still refused', async () => {
    const mine = await aBookingDetailsToken();
    const other = await aBookingDetailsToken();
    const uploadId = await sent(other);
    await verifyPendingUploads(db, storage, quiet);
    const res = await attach(mine, uploadId);
    expect(res.statusCode).toBe(400);
    const unknown = await attach(mine, crypto.randomUUID());
    expect(unknown.statusCode).toBe(400);
  });
});
