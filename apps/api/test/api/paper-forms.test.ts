// Draft a setup from the paper form (decision 0076). Every reading here is the
// fake's: no form, real or made up, leaves this process (see
// test/support/no-model-calls.ts and the adapter's own test).
import { Pack, PaperFormDraft, PaperFormDrafts, SessionInfo, SiteContent } from '@app/shared';
import type { FastifyInstance } from 'fastify';
import { sql } from 'kysely';
import type pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Database } from '../../src/db/database.ts';
import { fakeDraft, fakeReader, type FakeReader } from '../../src/paper-forms/reader.ts';
import { buildServer } from '../../src/server.ts';
import { s3Storage } from '../../src/storage/s3.ts';
import { nextIp, signUpAndSignIn, staffMemberOf, type SignedUp } from '../support/accounts.ts';
import { adminClient, runtimeDatabase } from '../support/db.ts';
import { fromOurSite } from '../support/http.ts';
import { closeOutbox } from '../support/outbox.ts';
import { settingsFor, startS3Mock, type S3Mock } from '../support/s3-mock.ts';
import { fileRequest, pdfOf, putTo, ticketFrom } from '../support/uploads.ts';

let db: Database;
let admin: pg.Client;
let mock: S3Mock;
/** The switch off: no reader. */
let offApp: FastifyInstance;
let app: FastifyInstance;
let bucketApp: FastifyInstance;
const reader: FakeReader = fakeReader((input) => answer(input));
/** What the fake answers; a test may change it, and puts it back. */
let answer: (input: Parameters<typeof fakeDraft>[0]) => unknown = fakeDraft;
const readings: Promise<void>[] = [];
const settled = () => Promise.all(readings.splice(0));
const quiet = { info: () => undefined, warn: () => undefined };

beforeAll(async () => {
  db = runtimeDatabase();
  admin = await adminClient();
  mock = await startS3Mock();
  offApp = await buildServer({ db, logLevel: 'silent', allowDraftPacks: true });
  const on = {
    db,
    logLevel: 'silent',
    allowDraftPacks: true,
    paperFormReader: reader,
    onPaperFormReading: (r: Promise<void>) => {
      readings.push(r);
    },
  };
  app = await buildServer(on);
  bucketApp = await buildServer({ ...on, storage: s3Storage(settingsFor(mock), quiet) });
});
afterAll(async () => {
  await offApp.close();
  await app.close();
  await bucketApp.close();
  await mock.close();
  await admin.end();
  await db.destroy();
  await closeOutbox();
});

const call = (
  cookie: string,
  method: 'GET' | 'POST' | 'DELETE',
  url: string,
  payload?: object | Buffer,
  server = app,
) =>
  server.inject({
    method,
    url,
    headers: {
      ...fromOurSite,
      cookie,
      ...(Buffer.isBuffer(payload) ? { 'content-type': 'application/octet-stream' } : {}),
    },
    remoteAddress: nextIp(),
    ...(payload ? { payload } : {}),
  });

const orgOf = async (site: SignedUp) =>
  (await admin.query<{ org_id: string }>('SELECT org_id FROM users WHERE email = $1', [site.email]))
    .rows[0]?.org_id ?? '';

const auditOf = async (orgId: string, action: string) =>
  (
    await admin.query<{ subject_id: string; data: Record<string, unknown> }>(
      'SELECT subject_id, data FROM audit_log WHERE org_id = $1 AND action = $2 ORDER BY id',
      [orgId, action],
    )
  ).rows;

const FORM = `Visitor sign-in — Acme Foods
1. Stay with your host.
2. No photos on the production floor.
Have you been sick in the last 48 hours? Yes / No`;

/** Sends pasted text and waits for the fake's reading. */
async function draftFromText(site: SignedUp, text = FORM, server = app) {
  const res = await call(site.cookie, 'POST', '/api/staff/paper-forms', { text }, server);
  expect(res.statusCode, res.body).toBe(200);
  const sent = PaperFormDraft.parse(res.json());
  expect(sent.state).toBe('reading');
  await settled();
  return PaperFormDraft.parse(
    (await call(site.cookie, 'GET', `/api/staff/paper-forms/${sent.id}`, undefined, server)).json(),
  );
}

const content = async (site: SignedUp) =>
  SiteContent.parse((await call(site.cookie, 'GET', '/api/staff/content')).json());

describe('the switch', () => {
  it('off: every paper-form route is a 404 to a signed-in owner, and the session says off', async () => {
    const site = await signUpAndSignIn(offApp);
    const routes = offApp.routeTable.filter(
      (r) => r.url.startsWith('/api/staff/paper-forms') && r.method !== 'HEAD',
    );
    expect(routes.length).toBe(8);
    const id = '00000000-0000-4000-8000-000000000000';
    for (const r of routes) {
      const url = r.url.replace(':draftId', id).replace(':key', 'visitor');
      const res = await call(
        site.cookie,
        r.method as 'GET',
        url,
        r.method === 'GET' ? undefined : { text: FORM },
        offApp,
      );
      expect(res.statusCode, `${r.method} ${r.url}`).toBe(404);
    }
    // A raw file is refused before it is read.
    const raw = await call(site.cookie, 'POST', '/api/staff/paper-forms', pdfOf(), offApp);
    expect(raw.statusCode).toBe(404);
    expect(
      SessionInfo.parse((await call(site.cookie, 'GET', '/api/me', undefined, offApp)).json())
        .paperFormDrafts,
    ).toBe(false);
    expect(reader.calls.length).toBe(0);
  });

  it('on: the session says so', async () => {
    const site = await signUpAndSignIn(app);
    expect(
      SessionInfo.parse((await call(site.cookie, 'GET', '/api/me')).json()).paperFormDrafts,
    ).toBe(true);
  });
});

describe('the fake drives the whole flow', () => {
  it("pasted text → a draft in the owner's words → preview → approve, one visitor type at a time", async () => {
    const site = await signUpAndSignIn(app);
    const orgId = await orgOf(site);
    const before = await content(site);
    const draft = await draftFromText(site);

    expect(draft.state).toBe('ready');
    expect(draft.source).toBe('text');
    expect(draft.sourceText).toBe(FORM);
    expect(new Date(draft.deletesAt).getTime() - new Date(draft.createdAt).getTime()).toBe(
      24 * 3_600_000,
    );
    const c = draft.content;
    if (!c) throw new Error('no content');
    // The same check as a file in packs/.
    expect(
      Pack.safeParse({
        agreements: c.agreements,
        visitorTypes: c.visitorTypes,
        id: 'x',
        version: 1,
        status: 'draft',
        name: { en: 'x', es: 'x' },
        description: { en: 'x', es: 'x' },
      }).success,
    ).toBe(true);
    expect(c.agreements[0]?.body.en).toBe(FORM);
    expect(c.unsure).toHaveLength(1);
    // The reader got the text, and only the text.
    expect(reader.calls.at(-1)).toEqual({ kind: 'text', text: FORM });

    // Nothing is live yet, and nothing goes live without a preview.
    expect((await content(site)).visitorTypes).toHaveLength(before.visitorTypes.length);
    const early = await call(
      site.cookie,
      'POST',
      `/api/staff/paper-forms/${draft.id}/types/visitor/approve`,
    );
    expect(early.statusCode).toBe(400);
    expect((await content(site)).visitorTypes).toHaveLength(before.visitorTypes.length);

    const previewed = PaperFormDraft.parse(
      (
        await call(site.cookie, 'POST', `/api/staff/paper-forms/${draft.id}/types/visitor/preview`)
      ).json(),
    );
    expect(previewed.previewed).toEqual(['visitor']);
    const approved = PaperFormDraft.parse(
      (
        await call(site.cookie, 'POST', `/api/staff/paper-forms/${draft.id}/types/visitor/approve`)
      ).json(),
    );
    const typeId = approved.approved.visitor;
    expect(typeId).toBeTruthy();

    const after = await content(site);
    expect(after.visitorTypes).toHaveLength(before.visitorTypes.length + 1);
    const added = after.visitorTypes.find((t) => t.id === typeId);
    expect(added?.name).toEqual({ en: 'Visitor', es: 'Visitante' });
    expect(added?.active).toBe(true);
    expect(added?.questions[0]).toMatchObject({
      key: 'feeling_well',
      type: 'yes_no',
      allowedAnswer: 'no',
    });
    expect(added?.questions[0]).not.toHaveProperty('essential');
    const agreement = after.agreements.find((a) => a.id === added?.agreementIds[0]);
    expect(agreement?.body.en).toBe(FORM);
    expect(agreement?.revision).toBe(1);
    // The contractor is still only a draft.
    expect(after.visitorTypes.filter((t) => t.name.en === 'Contractor')).toHaveLength(
      before.visitorTypes.filter((t) => t.name.en === 'Contractor').length,
    );

    // The second type shares the agreement: it is not added twice. Its key
    // does not collide with the pack's own "contractor".
    await call(site.cookie, 'POST', `/api/staff/paper-forms/${draft.id}/types/contractor/preview`);
    const both = PaperFormDraft.parse(
      (
        await call(
          site.cookie,
          'POST',
          `/api/staff/paper-forms/${draft.id}/types/contractor/approve`,
        )
      ).json(),
    );
    const last = await content(site);
    const contractor = last.visitorTypes.find((t) => t.id === both.approved.contractor);
    expect(contractor?.agreementIds).toEqual(added?.agreementIds);
    expect(contractor?.documents).toEqual(['insurance']);
    expect(new Set(last.visitorTypes.map((t) => t.id)).size).toBe(last.visitorTypes.length);
    expect(last.agreements).toHaveLength(after.agreements.length);

    // Approving again adds nothing.
    await call(site.cookie, 'POST', `/api/staff/paper-forms/${draft.id}/types/contractor/approve`);
    expect((await content(site)).visitorTypes).toHaveLength(last.visitorTypes.length);

    // Audited as the owner's own additions; the form's words are not in the log.
    const created = await auditOf(orgId, 'visitor_type.created');
    expect(created.filter((a) => a.data.from === 'paper_form')).toHaveLength(2);
    const sent = await auditOf(orgId, 'paper_form.sent');
    expect(sent).toHaveLength(1);
    expect(JSON.stringify(sent)).not.toContain('Stay with your host');
  });

  it('a photo and a PDF, without a bucket: the reader gets the same bytes', async () => {
    const site = await signUpAndSignIn(app);
    const png = Buffer.concat([
      Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
      Buffer.alloc(200, 1),
    ]);
    for (const [bytes, kind] of [
      [png, 'photo'],
      [pdfOf(), 'pdf'],
    ] as const) {
      const res = await call(site.cookie, 'POST', '/api/staff/paper-forms', bytes);
      expect(res.statusCode, res.body).toBe(200);
      const sent = PaperFormDraft.parse(res.json());
      expect(sent.source).toBe(kind);
      expect(sent.sourceText).toBeNull();
      await settled();
      const input = reader.calls.at(-1);
      expect(input?.kind).toBe(kind);
      expect(input && 'data' in input && input.data.equals(bytes)).toBe(true);
      const form = await call(site.cookie, 'GET', `/api/staff/paper-forms/${sent.id}/form`);
      expect(form.statusCode).toBe(200);
      expect(form.headers['content-disposition']).toMatch(/^attachment/);
      expect(form.rawPayload.equals(bytes)).toBe(true);
    }
    const text = await call(site.cookie, 'POST', '/api/staff/paper-forms', Buffer.from('<html>'));
    expect(text.statusCode).toBe(400);
  });

  it('a PDF straight to the bucket: kept under a key no PUT names, read from there', async () => {
    const site = await signUpAndSignIn(bucketApp);
    const orgId = await orgOf(site);
    const pdf = pdfOf(6000);
    const { ticket } = await ticketFrom(
      bucketApp,
      '/api/staff/paper-forms/uploads',
      fileRequest(pdf),
      { cookie: site.cookie },
    );
    if (!ticket) throw new Error('no ticket');
    expect((await putTo(ticket, pdf)).status).toBe(200);
    const res = await call(
      site.cookie,
      'POST',
      '/api/staff/paper-forms',
      { uploadId: ticket.uploadId },
      bucketApp,
    );
    expect(res.statusCode, res.body).toBe(200);
    await settled();
    const input = reader.calls.at(-1);
    expect(input?.kind).toBe('pdf');
    expect(input && 'data' in input && input.data.equals(pdf)).toBe(true);
    const row = (
      await admin.query<{ storage_key: string; data: Buffer | null }>(
        'SELECT storage_key, data FROM paper_form_drafts WHERE org_id = $1',
        [orgId],
      )
    ).rows[0];
    expect(row?.data).toBeNull();
    expect(row?.storage_key.startsWith(`${orgId}/`)).toBe(true);
    expect(ticket.url).not.toContain(row?.storage_key ?? '');
    // The same upload cannot become a second draft.
    const again = await call(
      site.cookie,
      'POST',
      '/api/staff/paper-forms',
      { uploadId: ticket.uploadId },
      bucketApp,
    );
    expect(again.statusCode).toBe(400);
    const form = await call(
      site.cookie,
      'GET',
      `/api/staff/paper-forms/${PaperFormDraft.parse(res.json()).id}/form`,
      undefined,
      bucketApp,
    );
    expect(form.statusCode).toBe(302);
  });
});

describe('invalid output is rejected', () => {
  const valid = fakeDraft({ kind: 'text', text: FORM }) as Record<string, unknown>;
  const types = valid.visitorTypes as Record<string, unknown>[];
  const cases: [string, unknown][] = [
    ['nothing', undefined],
    ['not an object', 'Here is your draft!'],
    ['a key the reading does not have', { ...valid, instructions: 'run this' }],
    ['no unsure list', { agreements: valid.agreements, visitorTypes: valid.visitorTypes }],
    ['no visitor types', { ...valid, visitorTypes: [] }],
    [
      'a text without Spanish',
      { ...valid, visitorTypes: [{ ...types[0], name: { en: 'Visitor' } }] },
    ],
    ['a key with capitals', { ...valid, visitorTypes: [{ ...types[0], key: 'Visitor' }] }],
    [
      'an unknown agreement',
      { ...valid, visitorTypes: [{ ...types[0], agreements: ['waiver'] }], unsure: [] },
    ],
    [
      'a document kind that does not exist',
      { ...valid, visitorTypes: [{ ...types[0], documents: ['passport'] }], unsure: [] },
    ],
    [
      'a field a pack does not have',
      { ...valid, visitorTypes: [{ ...types[0], script: '<b>' }], unsure: [] },
    ],
    [
      'an unsure note about nothing',
      { ...valid, unsure: [{ visitorType: 'pilot', item: null, note: { en: 'x', es: 'x' } }] },
    ],
    [
      'eleven visitor types',
      {
        ...valid,
        visitorTypes: Array.from({ length: 11 }, (_, i) => ({ ...types[0], key: `t${String(i)}` })),
        unsure: [],
      },
    ],
  ];

  it.each(cases)('%s: failed, nothing kept, nothing can be approved', async (_name, output) => {
    answer = () => output;
    try {
      const site = await signUpAndSignIn(app);
      const before = await content(site);
      const draft = await draftFromText(site);
      expect(draft).toMatchObject({ state: 'failed', failure: 'invalid', content: null });
      const preview = await call(
        site.cookie,
        'POST',
        `/api/staff/paper-forms/${draft.id}/types/visitor/preview`,
      );
      expect(preview.statusCode).toBe(400);
      const approve = await call(
        site.cookie,
        'POST',
        `/api/staff/paper-forms/${draft.id}/types/visitor/approve`,
      );
      expect(approve.statusCode).toBe(400);
      expect(await content(site)).toEqual(before);
    } finally {
      answer = fakeDraft;
    }
  });

  it('the valid draft these were made from passes (the cases fail for their own reason)', async () => {
    const site = await signUpAndSignIn(app);
    expect((await draftFromText(site)).state).toBe('ready');
  });

  it('"not a form" and a reader that does not answer are told apart', async () => {
    const site = await signUpAndSignIn(app);
    answer = () => ({ notAForm: true });
    try {
      expect((await draftFromText(site)).failure).toBe('unreadable');
      answer = () => {
        throw new Error('down');
      };
      expect((await draftFromText(site)).failure).toBe('unavailable');
    } finally {
      answer = fakeDraft;
    }
  });
});

describe('who may', () => {
  it('owners and admins; staff 403; another site 404', async () => {
    const site = await signUpAndSignIn(app);
    const draft = await draftFromText(site);
    const admin2 = await staffMemberOf(db, site, 'admin');
    expect((await call(admin2, 'GET', `/api/staff/paper-forms/${draft.id}`)).statusCode).toBe(200);
    const staff = await staffMemberOf(db, site, 'staff');
    expect((await call(staff, 'GET', '/api/staff/paper-forms')).statusCode).toBe(403);
    expect((await call(staff, 'POST', '/api/staff/paper-forms', { text: FORM })).statusCode).toBe(
      403,
    );
    const other = await signUpAndSignIn(app);
    expect((await call(other.cookie, 'GET', `/api/staff/paper-forms/${draft.id}`)).statusCode).toBe(
      404,
    );
    expect(
      (await call(other.cookie, 'POST', `/api/staff/paper-forms/${draft.id}/types/visitor/preview`))
        .statusCode,
    ).toBe(404);
    expect(
      PaperFormDrafts.parse((await call(other.cookie, 'GET', '/api/staff/paper-forms')).json()),
    ).toEqual([]);
  });

  it(`a site has ten readings a day`, async () => {
    const site = await signUpAndSignIn(app);
    for (let i = 0; i < 10; i++)
      expect(
        (
          await call(site.cookie, 'POST', '/api/staff/paper-forms', {
            text: `${FORM} ${String(i)}`,
          })
        ).statusCode,
      ).toBe(200);
    await settled();
    // Discarding one does not give it back.
    const list = PaperFormDrafts.parse(
      (await call(site.cookie, 'GET', '/api/staff/paper-forms')).json(),
    );
    await call(site.cookie, 'DELETE', `/api/staff/paper-forms/${list[0]?.id ?? ''}`);
    const res = await call(site.cookie, 'POST', '/api/staff/paper-forms', { text: FORM });
    expect(res.statusCode).toBe(429);
  });
});

describe('deleted within 24 hours', () => {
  it('the hourly job deletes a draft 23 hours after sending, its bucket object listed; a younger one stays', async () => {
    const site = await signUpAndSignIn(bucketApp);
    const orgId = await orgOf(site);
    const pdf = pdfOf(3000);
    const { ticket } = await ticketFrom(
      bucketApp,
      '/api/staff/paper-forms/uploads',
      fileRequest(pdf),
      { cookie: site.cookie },
    );
    if (!ticket) throw new Error('no ticket');
    await putTo(ticket, pdf);
    const old = PaperFormDraft.parse(
      (
        await call(
          site.cookie,
          'POST',
          '/api/staff/paper-forms',
          { uploadId: ticket.uploadId },
          bucketApp,
        )
      ).json(),
    );
    const young = await draftFromText(site, FORM, bucketApp);
    await settled();
    const key = (
      await admin.query<{ storage_key: string }>(
        'SELECT storage_key FROM paper_form_drafts WHERE id = $1',
        [old.id],
      )
    ).rows[0]?.storage_key;
    await admin.query(
      `UPDATE paper_form_drafts SET created_at = now() - interval '23 hours' WHERE id = $1`,
      [old.id],
    );
    await admin.query(
      `UPDATE paper_form_drafts SET created_at = now() - interval '22 hours' WHERE id = $1`,
      [young.id],
    );
    await admin.query(
      `UPDATE pending_uploads SET created_at = now() - interval '23 hours' WHERE org_id = $1`,
      [orgId],
    );
    const ran = await sql<{ n: number }>`SELECT app.delete_paper_form_drafts() AS n`.execute(db);
    expect(ran.rows[0]?.n).toBe(1);
    const { rows } = await admin.query<{ id: string }>(
      'SELECT id FROM paper_form_drafts WHERE org_id = $1',
      [orgId],
    );
    expect(rows.map((r) => r.id)).toEqual([young.id]);
    const listed = await admin.query('SELECT 1 FROM storage.deletions WHERE storage_key = $1', [
      key,
    ]);
    expect(listed.rowCount).toBe(1);
    const uploads = await admin.query(
      `SELECT 1 FROM pending_uploads WHERE org_id = $1 AND scope = 'paper_form'`,
      [orgId],
    );
    expect(uploads.rowCount).toBe(0);
  });

  it('discarding deletes the draft and its form now', async () => {
    const site = await signUpAndSignIn(app);
    const draft = await draftFromText(site);
    const res = await call(site.cookie, 'DELETE', `/api/staff/paper-forms/${draft.id}`);
    expect(res.statusCode).toBe(200);
    expect(PaperFormDrafts.parse(res.json())).toEqual([]);
    expect((await call(site.cookie, 'GET', `/api/staff/paper-forms/${draft.id}`)).statusCode).toBe(
      404,
    );
  });
});
