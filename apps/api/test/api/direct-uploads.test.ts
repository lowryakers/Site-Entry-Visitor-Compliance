// Files straight from the browser to the private bucket (decision 0058), end
// to end against an S3-compatible server in this process: ticket, PUT, then
// sign-in, a late document or a bill of lading; the checks that refuse what
// should be refused; and the same access rules as before for everything.
import {
  DetailsView,
  EntryConfig,
  ScheduleSettings,
  SignInResponse,
  VisitDetail,
  VisitSummaries,
  type ScheduleSettingsUpdate,
  type SignInRequest,
} from '@app/shared';
import type { FastifyInstance, LightMyRequestResponse } from 'fastify';
import type pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Database } from '../../src/db/database.ts';
import { DEMO_ENTRY_TOKEN } from '../../src/domain/demo.ts';
import { buildServer } from '../../src/server.ts';
import { verifyPendingUploads } from '../../src/storage/jobs.ts';
import { s3Storage } from '../../src/storage/s3.ts';
import type { Storage } from '../../src/storage/types.ts';
import { nextIp, signUpAndSignIn, type SignedUp } from '../support/accounts.ts';
import { adminClient, runtimeDatabase } from '../support/db.ts';
import { fromOurSite } from '../support/http.ts';
import { isolatedDatabase } from '../support/isolated.ts';
import { closeOutbox } from '../support/outbox.ts';
import { settingsFor, startS3Mock, type S3Mock } from '../support/s3-mock.ts';
import { typeByKey, validSignIn } from '../support/sign-in.ts';
import { day, fileRequest, htmlOf, pdfOf, putTo, ticketFrom } from '../support/uploads.ts';

// The verifier works across every organization: with the shared database,
// another file's verifier (its own bucket) would claim this file's uploads.
isolatedDatabase('direct_uploads');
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
    schedulingEnabled: true,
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

const config = async (site: SignedUp, server = app) =>
  EntryConfig.parse(
    (await server.inject({ method: 'GET', url: `/api/entry/${site.entryToken}` })).json(),
  );

const entryTicket = (site: SignedUp, body: Buffer, over: object = {}, server = app, ip?: string) =>
  ticketFrom(
    server,
    `/api/entry/${site.entryToken}/uploads`,
    { kind: 'insurance', expiresOn: day(200), ...fileRequest(body), ...over },
    {},
    ip,
  );

async function contractorSignsIn(
  site: SignedUp,
  documents: SignInRequest['documents'],
  language: 'en' | 'es' = 'en',
  server = app,
) {
  const request = validSignIn(typeByKey(await config(site, server), 'contractor'), language, {
    firstName: 'Rosa',
    lastName: 'Diaz',
  });
  return server.inject({
    method: 'POST',
    url: `/api/entry/${site.entryToken}/visits`,
    headers: fromOurSite,
    remoteAddress: nextIp(),
    payload: { ...request, documents },
  });
}

const signedIn = (res: { statusCode: number; body: string; json: () => unknown }) => {
  if (res.statusCode !== 200) throw new Error(`sign-in ${String(res.statusCode)}: ${res.body}`);
  const body = SignInResponse.parse(res.json());
  if (body.outcome !== 'signed_in') throw new Error(`expected signed_in, got ${body.outcome}`);
  return body;
};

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

const setPolicy = (site: SignedUp, expiredDocuments: 'warn' | 'block') =>
  app.inject({
    method: 'PUT',
    url: '/api/staff/settings',
    headers: { ...fromOurSite, cookie: site.cookie },
    payload: { expiredDocuments, retentionYears: 2 },
  });

const pendingRow = async (uploadId: string) =>
  (
    await admin.query<{ state: string; visit_id: string | null; document_id: string | null }>(
      'SELECT state, visit_id, document_id FROM pending_uploads WHERE id = $1',
      [uploadId],
    )
  ).rows[0];

describe('a visitor document', () => {
  it('the entry page says files go straight to the bucket', async () => {
    const site = await signUpAndSignIn(app);
    expect((await config(site)).site.uploads).toBe('direct');
  });

  it('happy path: ticket, PUT to the bucket, sign-in; on file, received, and opens for staff', async () => {
    const site = await signUpAndSignIn(app);
    const file = pdfOf(50_000);
    const { ticket } = await entryTicket(site, file);
    if (!ticket) throw new Error('no ticket');
    // Nothing secret but the signed URL; the key is <org>/<uuid>, no names.
    expect(Object.keys(ticket).sort()).toEqual([
      'expiresAt',
      'headers',
      'method',
      'uploadId',
      'url',
    ]);
    expect(new URL(ticket.url).pathname).toMatch(/\/[0-9a-f-]{36}\/[0-9a-f-]{36}$/);
    expect((await putTo(ticket, file)).status).toBe(200);

    const body = signedIn(
      await contractorSignsIn(site, [{ kind: 'insurance', uploadId: ticket.uploadId }]),
    );
    expect(body.uploads).toEqual([
      { kind: 'insurance', uploadId: ticket.uploadId, status: 'received' },
    ]);
    expect(body.documents).toHaveLength(1); // the token that offers it again next time
    expect(await pendingRow(ticket.uploadId)).toMatchObject({ state: 'attached' });

    const [visit] = await onSite(site);
    const doc = visit?.documents[0];
    expect(doc).toMatchObject({ status: 'current', upload: 'received' });
    // The row holds a key, no bytes.
    const row = (
      await admin.query<{ data: Buffer | null; storage_key: string; size_bytes: number }>(
        'SELECT data, storage_key, size_bytes FROM documents WHERE id = $1',
        [doc?.documentId],
      )
    ).rows[0];
    expect(row).toMatchObject({ data: null, size_bytes: file.length });

    // Staff open it: a 302 to a 60-second link, no body, never cached.
    const open = await app.inject({
      method: 'GET',
      url: `/api/staff/documents/${doc?.documentId ?? ''}`,
      headers: { cookie: site.cookie },
    });
    expect(open.statusCode).toBe(302);
    expect(open.body).toBe('');
    expect(open.headers['cache-control']).toBe('no-store');
    const location = new URL(String(open.headers.location));
    expect(location.searchParams.get('X-Amz-Expires')).toBe('60');
    expect(location.searchParams.get('response-content-type')).toBe('application/pdf');
    expect(location.searchParams.get('response-content-disposition')).toBe(
      'inline; filename="insurance.pdf"',
    );
    const fetched = await fetch(location);
    expect(fetched.status).toBe(200);
    expect(Buffer.from(await fetched.arrayBuffer()).equals(file)).toBe(true);
  });

  it('a PUT of another size or type is refused by the signature; sign-in still completes, waiting', async () => {
    const site = await signUpAndSignIn(app);
    const file = pdfOf(10_000);
    const { ticket } = await entryTicket(site, file);
    if (!ticket) throw new Error('no ticket');
    expect((await putTo(ticket, pdfOf(10_001))).status).toBe(403);
    expect((await putTo(ticket, file, { 'Content-Type': 'image/png' })).status).toBe(403);
    const body = signedIn(
      await contractorSignsIn(site, [{ kind: 'insurance', uploadId: ticket.uploadId }]),
    );
    expect(body.uploads).toEqual([
      { kind: 'insurance', uploadId: ticket.uploadId, status: 'waiting' },
    ]);
    const [visit] = await onSite(site);
    expect(visit?.documents[0]).toMatchObject({ status: 'missing', upload: 'waiting' });
  });

  it('a file whose own bytes are not a photo or PDF is refused and deleted', async () => {
    const site = await signUpAndSignIn(app);
    const bytes = htmlOf();
    const { ticket } = await entryTicket(site, bytes);
    if (!ticket) throw new Error('no ticket');
    expect((await putTo(ticket, bytes)).status).toBe(200);
    const key = [...mock.objects.keys()].find((k) => ticket.url.includes(k));
    expect(key).toBeDefined();
    const res = await contractorSignsIn(site, [{ kind: 'insurance', uploadId: ticket.uploadId }]);
    expect(res.statusCode).toBe(400);
    expect(res.json()).toMatchObject({
      error: { message: 'The document must be a photo or a PDF' },
    });
    expect(mock.objects.has(key ?? '')).toBe(false);
    expect(await pendingRow(ticket.uploadId)).toMatchObject({ state: 'failed' });
  });

  it('an upload id is used once; an expired one is refused', async () => {
    const site = await signUpAndSignIn(app);
    const file = pdfOf();
    const { ticket } = await entryTicket(site, file);
    if (!ticket) throw new Error('no ticket');
    await putTo(ticket, file);
    signedIn(await contractorSignsIn(site, [{ kind: 'insurance', uploadId: ticket.uploadId }]));
    const again = await contractorSignsIn(site, [{ kind: 'insurance', uploadId: ticket.uploadId }]);
    expect(again.statusCode).toBe(400);

    const late = (await entryTicket(site, file)).ticket;
    if (!late) throw new Error('no ticket');
    await putTo(late, file);
    await admin.query(
      "UPDATE pending_uploads SET expires_at = now() - interval '16 minutes' WHERE id = $1",
      [late.uploadId],
    );
    expect(
      (await contractorSignsIn(site, [{ kind: 'insurance', uploadId: late.uploadId }])).statusCode,
    ).toBe(400);
  });

  it('two sign-ins naming the same upload at once: one document, the other refused', async () => {
    const site = await signUpAndSignIn(app);
    const file = pdfOf();
    const { ticket } = await entryTicket(site, file);
    if (!ticket) throw new Error('no ticket');
    await putTo(ticket, file);
    const both = await Promise.all([
      contractorSignsIn(site, [{ kind: 'insurance', uploadId: ticket.uploadId }]),
      contractorSignsIn(site, [{ kind: 'insurance', uploadId: ticket.uploadId }]),
    ]);
    expect(both.map((r) => r.statusCode).sort()).toEqual([200, 400]);
    // One document from the one upload (kept under the copy's key, decision 0058).
    const docs = await admin.query(
      'SELECT d.id FROM documents d WHERE d.org_id = (SELECT org_id FROM pending_uploads WHERE id = $1)',
      [ticket.uploadId],
    );
    expect(docs.rows).toHaveLength(1);
  });

  it("another site's upload id, document and retry are refused", async () => {
    const a = await signUpAndSignIn(app);
    const b = await signUpAndSignIn(app);
    const file = pdfOf();
    const { ticket } = await entryTicket(a, file);
    if (!ticket) throw new Error('no ticket');
    await putTo(ticket, file);
    expect(
      (await contractorSignsIn(b, [{ kind: 'insurance', uploadId: ticket.uploadId }])).statusCode,
    ).toBe(400);
    const retry = await ticketFrom(app, `/api/entry/${b.entryToken}/uploads/retry`, {
      uploadId: ticket.uploadId,
    });
    expect(retry.res.statusCode).toBe(400);
    // A's own sign-in still works: B's attempt changed nothing.
    signedIn(await contractorSignsIn(a, [{ kind: 'insurance', uploadId: ticket.uploadId }]));
    const docId = (await onSite(a))[0]?.documents[0]?.documentId ?? '';
    const asB = await app.inject({
      method: 'GET',
      url: `/api/staff/documents/${docId}`,
      headers: { cookie: b.cookie },
    });
    expect(asB.statusCode).toBe(404);
    expect(asB.headers.location).toBeUndefined();
  });

  it('a retry before the upload is submitted gives a new signed PUT for the same file slot', async () => {
    const site = await signUpAndSignIn(app);
    const file = pdfOf();
    const { ticket } = await entryTicket(site, file);
    if (!ticket) throw new Error('no ticket');
    const retry = await ticketFrom(app, `/api/entry/${site.entryToken}/uploads/retry`, {
      uploadId: ticket.uploadId,
    });
    expect(retry.ticket?.uploadId).toBe(ticket.uploadId);
    expect(new URL(retry.ticket?.url ?? '').pathname).toBe(new URL(ticket.url).pathname);
    expect((await putTo(retry.ticket ?? ticket, file)).status).toBe(200);
  });

  it('where the site stops entry without a document, a file the bucket has not confirmed is a clear 503', async () => {
    const site = await signUpAndSignIn(app);
    expect((await setPolicy(site, 'block')).statusCode).toBe(200);
    const file = pdfOf();
    const { ticket } = await entryTicket(site, file);
    if (!ticket) throw new Error('no ticket');
    // Never sent: the bucket has no such object.
    const res = await contractorSignsIn(
      site,
      [{ kind: 'insurance', uploadId: ticket.uploadId }],
      'es',
    );
    expect(res.statusCode).toBe(503);
    expect(res.headers['retry-after']).toBe('10');
    expect(res.json()).toEqual({
      error: {
        code: 'storage_unavailable',
        message:
          'No pudimos guardar su documento. Inténtelo de nuevo o pida a su anfitrión que le deje entrar.',
        id: expect.any(String) as string,
      },
    });
    // Sent, it signs in.
    await putTo(ticket, file);
    const body = signedIn(
      await contractorSignsIn(site, [{ kind: 'insurance', uploadId: ticket.uploadId }]),
    );
    expect(body.uploads[0]?.status).toBe('received');
  });

  it('the demo takes no documents', async () => {
    const demo = await buildServer({ db, logLevel: 'silent', storage, demoEnabled: true });
    try {
      const res = await demo.inject({
        method: 'POST',
        url: `/api/entry/${DEMO_ENTRY_TOKEN}/uploads`,
        headers: fromOurSite,
        remoteAddress: nextIp(),
        payload: { kind: 'insurance', expiresOn: day(100), ...fileRequest(pdfOf()) },
      });
      expect(res.statusCode).toBe(400);
      expect(res.json()).toMatchObject({ error: { message: 'The demo takes no documents.' } });
    } finally {
      await demo.close();
    }
  });

  it("the site's daily cap counts files issued a signed upload", async () => {
    const capped = await buildServer({
      db,
      logLevel: 'silent',
      allowDraftPacks: true,
      storage,
      documentsMaxPerDay: 1,
    });
    try {
      const site = await signUpAndSignIn(capped);
      const file = pdfOf();
      expect((await entryTicket(site, file, {}, capped)).res.statusCode).toBe(200);
      const second = await entryTicket(site, file, {}, capped);
      expect(second.res.statusCode).toBe(429);
      expect(second.res.json()).toMatchObject({ error: { code: 'too_many_uploads' } });
    } finally {
      await capped.close();
    }
  });

  it('the rate limit still applies: 30 a minute from one address', async () => {
    const site = await signUpAndSignIn(app);
    const ip = nextIp();
    const codes: number[] = [];
    for (let i = 0; i < 31; i++)
      codes.push((await entryTicket(site, pdfOf(100), {}, app, ip)).res.statusCode);
    expect(codes.slice(0, 30).every((c) => c === 200)).toBe(true);
    expect(codes[30]).toBe(429);
  });

  it('declared types and sizes outside the rules are refused before any URL is made', async () => {
    const site = await signUpAndSignIn(app);
    for (const over of [
      { contentType: 'text/html' },
      { contentType: 'image/svg+xml' },
      { size: 0 },
      { size: 8 * 1024 * 1024 + 1 },
      { sha256: 'nope' },
    ])
      expect((await entryTicket(site, pdfOf(), over)).res.statusCode).toBe(400);
  });
});

describe('a late document added by staff', () => {
  it('ticket, PUT, attach: on file as added later, received, and opens', async () => {
    const site = await signUpAndSignIn(app);
    signedIn(await contractorSignsIn(site, []));
    const [visit] = await onSite(site);
    const file = pdfOf(20_000);
    const base = `/api/staff/visits/${visit?.id ?? ''}/documents/insurance`;
    const { ticket, res } = await ticketFrom(
      app,
      `${base}/uploads`,
      { expiresOn: day(100), ...fileRequest(file) },
      { cookie: site.cookie },
    );
    if (!ticket) throw new Error(`no ticket ${res.body}`);
    expect((await putTo(ticket, file)).status).toBe(200);
    const attached = await app.inject({
      method: 'POST',
      url: `${base}?expiresOn=${day(100)}`,
      headers: { ...fromOurSite, cookie: site.cookie },
      payload: { uploadId: ticket.uploadId },
    });
    expect(attached.statusCode).toBe(200);
    const detail = VisitDetail.parse(attached.json());
    expect(detail.documents[0]).toMatchObject({
      status: 'current',
      source: 'staff_later',
      upload: 'received',
    });
    const open = await app.inject({
      method: 'GET',
      url: `/api/staff/documents/${detail.documents[0]?.documentId ?? ''}`,
      headers: { cookie: site.cookie },
    });
    expect(open.statusCode).toBe(302);
  });

  it("a staff member of another site cannot issue for, or attach to, this site's visit", async () => {
    const site = await signUpAndSignIn(app);
    const other = await signUpAndSignIn(app);
    signedIn(await contractorSignsIn(site, []));
    const [visit] = await onSite(site);
    const base = `/api/staff/visits/${visit?.id ?? ''}/documents/insurance`;
    const file = pdfOf();
    const asOther = await ticketFrom(
      app,
      `${base}/uploads`,
      { expiresOn: day(100), ...fileRequest(file) },
      { cookie: other.cookie },
    );
    expect(asOther.res.statusCode).toBe(404);
  });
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

async function aBooking(): Promise<{ site: SignedUp; details: string }> {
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
  return { site, details: made.json<{ detailsToken: string }>().detailsToken };
}

describe('a bill of lading', () => {
  it('ticket, PUT, attach: listed for the carrier and opens for staff', async () => {
    const { site, details } = await aBooking();
    const view = DetailsView.parse(
      (await app.inject({ method: 'GET', url: `/api/bookings/details/${details}` })).json(),
    );
    expect(view.uploads).toBe('direct');
    const file = pdfOf(30_000);
    const { ticket } = await ticketFrom(
      app,
      `/api/bookings/details/${details}/bol/uploads`,
      fileRequest(file),
    );
    if (!ticket) throw new Error('no ticket');
    expect((await putTo(ticket, file)).status).toBe(200);
    const attached = await app.inject({
      method: 'POST',
      url: `/api/bookings/details/${details}/bol`,
      headers: fromOurSite,
      remoteAddress: nextIp(),
      payload: { uploadId: ticket.uploadId },
    });
    expect(attached.statusCode).toBe(200);
    const after = DetailsView.parse(attached.json());
    expect(after.files).toHaveLength(1);
    expect(after.pendingFiles).toEqual([]);
    const open = await app.inject({
      method: 'GET',
      url: `/api/staff/booking-files/${after.files[0]?.id ?? ''}`,
      headers: { cookie: site.cookie },
    });
    expect(open.statusCode).toBe(302);
    expect(
      new URL(String(open.headers.location)).searchParams.get('response-content-disposition'),
    ).toBe('inline; filename="bill-of-lading.pdf"');
  });

  it('not sent yet: the booking lists it as waiting; three files at most, pending included', async () => {
    const { details } = await aBooking();
    const file = pdfOf();
    const tickets = [];
    for (let i = 0; i < 3; i++) {
      const { ticket } = await ticketFrom(
        app,
        `/api/bookings/details/${details}/bol/uploads`,
        fileRequest(file),
      );
      tickets.push(ticket);
    }
    expect(tickets.every(Boolean)).toBe(true);
    const fourth = await ticketFrom(
      app,
      `/api/bookings/details/${details}/bol/uploads`,
      fileRequest(file),
    );
    expect(fourth.res.statusCode).toBe(400);
    const attached = await app.inject({
      method: 'POST',
      url: `/api/bookings/details/${details}/bol`,
      headers: fromOurSite,
      remoteAddress: nextIp(),
      payload: { uploadId: tickets[0]?.uploadId },
    });
    expect(DetailsView.parse(attached.json()).pendingFiles[0]).toMatchObject({ status: 'waiting' });
  });
});

// The background verifier (every minute, decision 0058) may take a booking's or
// a late document's upload from the moment it is issued: those slots already
// name their booking or visit. When it records a sent file before the page's
// own attach, or while the page is checking it, the page's attach must still
// answer with the file on record, once, not "already used" (an iPhone carrier
// was told their bill of lading failed; CI run 49400001457).
interface Slot {
  name: string;
  /** Issues a ticket for a new slot; `attach` names the upload as the page does. */
  open: () => Promise<{
    ticket: NonNullable<Awaited<ReturnType<typeof ticketFrom>>['ticket']>;
    attach: (server: FastifyInstance, uploadId: string) => Promise<LightMyRequestResponse>;
    /** The files on record, as the attach's answer lists them. */
    recorded: (body: unknown) => number;
    file: Buffer;
  }>;
}
const SLOTS: Slot[] = [
  {
    name: 'a bill of lading',
    open: async () => {
      const { details } = await aBooking();
      const file = pdfOf(30_000);
      const { ticket, res } = await ticketFrom(
        app,
        `/api/bookings/details/${details}/bol/uploads`,
        fileRequest(file),
      );
      if (!ticket) throw new Error(`no ticket ${res.body}`);
      return {
        ticket,
        file,
        attach: (server, uploadId) =>
          server.inject({
            method: 'POST',
            url: `/api/bookings/details/${details}/bol`,
            headers: fromOurSite,
            remoteAddress: nextIp(),
            payload: { uploadId },
          }),
        recorded: (body) => {
          const view = DetailsView.parse(body);
          expect(view.pendingFiles).toEqual([]);
          return view.files.length;
        },
      };
    },
  },
  {
    name: 'a late document',
    open: async () => {
      const site = await signUpAndSignIn(app);
      signedIn(await contractorSignsIn(site, []));
      const [visit] = await onSite(site);
      const file = pdfOf(20_000);
      const base = `/api/staff/visits/${visit?.id ?? ''}/documents/insurance`;
      const { ticket, res } = await ticketFrom(
        app,
        `${base}/uploads`,
        { expiresOn: day(100), ...fileRequest(file) },
        { cookie: site.cookie },
      );
      if (!ticket) throw new Error(`no ticket ${res.body}`);
      return {
        ticket,
        file,
        attach: (server, uploadId) =>
          server.inject({
            method: 'POST',
            url: `${base}?expiresOn=${day(100)}`,
            headers: { ...fromOurSite, cookie: site.cookie },
            payload: { uploadId },
          }),
        recorded: (body) => {
          const detail = VisitDetail.parse(body);
          expect(detail.documents.map((d) => d.upload)).toEqual(['received']);
          return detail.documents.length;
        },
      };
    },
  },
];

/** One verifier run that reaches every due upload, however many other tests left. */
const verifierRuns = (using: Storage) => verifyPendingUploads(db, using, jobLog, 100);

describe.each(SLOTS)('$name the verifier records before the page attaches', ({ open }) => {
  it('the page attaches after the verifier recorded it: the file, once', async () => {
    const slot = await open();
    expect((await putTo(slot.ticket, slot.file)).status).toBe(200);
    await verifierRuns(storage);
    expect((await pendingRow(slot.ticket.uploadId))?.state).toBe('attached');
    const res = await slot.attach(app, slot.ticket.uploadId);
    expect(res.statusCode, res.body).toBe(200);
    expect(slot.recorded(res.json())).toBe(1);
  });

  it('the verifier records it while the page is checking it: the file, once', async () => {
    const slot = await open();
    expect((await putTo(slot.ticket, slot.file)).status).toBe(200);
    // The page's check copies the object; just then, the verifier runs and records it.
    let raced = false;
    const racing: Storage = {
      ...storage,
      copy: async (from, to) => {
        if (!raced) {
          raced = true;
          await verifierRuns(storage);
        }
        return storage.copy(from, to);
      },
    };
    const server = await buildServer({
      db,
      logLevel: 'silent',
      allowDraftPacks: true,
      storage: racing,
      schedulingEnabled: true,
      documentsMaxPerDay: 300,
    });
    try {
      const res = await slot.attach(server, slot.ticket.uploadId);
      expect(raced).toBe(true);
      expect(res.statusCode, res.body).toBe(200);
      expect(slot.recorded(res.json())).toBe(1);
    } finally {
      await server.close();
    }
  });
});

describe('without a bucket', () => {
  it('the entry page says inline and the upload routes answer 404', async () => {
    const inline = await buildServer({ db, logLevel: 'silent', allowDraftPacks: true });
    try {
      const site = await signUpAndSignIn(inline);
      expect((await config(site, inline)).site.uploads).toBe('inline');
      expect((await entryTicket(site, pdfOf(), {}, inline)).res.statusCode).toBe(404);
    } finally {
      await inline.close();
    }
  });
});
