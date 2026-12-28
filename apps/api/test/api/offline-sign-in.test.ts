// Sign-ins a kiosk tablet finished with no signal (decision 0090): stored once
// however often they are sent, never with a screening answer, with the
// tablet's clock beside the server's, and refused only when they could not
// have come from the tablet's form or are older than the tablet keeps them.
import { randomUUID } from 'node:crypto';
import {
  EntryConfig,
  isScreeningQuestion,
  OFFLINE_BATCH_MAX,
  OfflineBatchResponse,
  type EntryVisitorType,
  type OfflineSignInRequest,
  type Pack,
} from '@app/shared';
import type { FastifyInstance } from 'fastify';
import { sql } from 'kysely';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Database } from '../../src/db/database.ts';
import { withTenant } from '../../src/db/tenant.ts';
import { createCustomer, type CreatedCustomer } from '../../src/domain/setup.ts';
import { hashToken } from '../../src/domain/tokens.ts';
import { loadPacks } from '../../src/packs/catalog.ts';
import { buildServer } from '../../src/server.ts';
import { runtimeDatabase } from '../support/db.ts';
import { answersFor, validSignIn } from '../support/sign-in.ts';
import { fromOurSite } from '../support/http.ts';
import { day, pdfOf, sha256 } from '../support/uploads.ts';
import { getDocument } from 'pdfjs-dist/legacy/build/pdf.mjs';
import { visitsCsv } from '../../src/exports/csv.ts';
import { visitsPdf } from '../../src/exports/pdf.ts';
import { loadExport } from '../../src/exports/records.ts';

const pack = loadPacks().get('food_plant') as Pack;

let db: Database;
let app: FastifyInstance;
beforeAll(async () => {
  db = runtimeDatabase();
  app = await buildServer({ db, logLevel: 'silent' });
});
afterAll(async () => {
  await app.close();
  await db.destroy();
});

let ip = 0;
const nextIp = () => `10.9.${Math.floor(++ip / 250)}.${ip % 250}`;

interface Kiosk {
  customer: CreatedCustomer;
  token: string;
  config: EntryConfig;
  /** A type with screening questions. */
  type: EntryVisitorType;
}

async function newKiosk(): Promise<Kiosk> {
  const customer = await createCustomer(db, {
    organizationName: 'Acme Foods',
    locationName: 'Plant 1',
    timezone: 'America/Denver',
    pack,
  });
  const token = `kiosk_off_${randomUUID().replace(/-/g, '').slice(0, 16)}`;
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
  const config = EntryConfig.parse(res.json());
  const type = config.visitorTypes.find((t) => t.questions.some(isScreeningQuestion));
  if (!type) throw new Error('food_plant has no screening question');
  return { customer, token, config, type };
}

/** What the tablet keeps for one sign-in: the answers without any screening one. */
function kept(k: Kiosk, n: number, over: Partial<OfflineSignInRequest> = {}): OfflineSignInRequest {
  const online = validSignIn(k.type, 'en', { firstName: `Ana${String(n)}`, lastName: 'Gate' });
  const screening = new Set(k.type.questions.filter(isScreeningQuestion).map((q) => q.key));
  const answers = Object.fromEntries(
    Object.entries(answersFor(k.type)).filter(([key]) => !screening.has(key)),
  );
  const at = new Date(Date.now() - 60 * 60_000).toISOString();
  return {
    visitorTypeId: online.visitorTypeId,
    language: 'en',
    person: online.person,
    answers,
    signatures: online.signatures,
    clientId: randomUUID(),
    recordedAt: at,
    sentAt: new Date().toISOString(),
    screening: 'passed',
    ...over,
  };
}

async function send(k: Kiosk, signIns: OfflineSignInRequest[], token = k.token) {
  const res = await app.inject({
    method: 'POST',
    headers: fromOurSite,
    url: `/api/entry/${token}/offline-visits`,
    payload: { signIns },
    remoteAddress: nextIp(),
  });
  return { status: res.statusCode, body: res.json<unknown>() };
}

const results = async (k: Kiosk, signIns: OfflineSignInRequest[]) => {
  const res = await send(k, signIns);
  expect(res.status).toBe(200);
  return OfflineBatchResponse.parse(res.body).results;
};

const visitsOf = (k: Kiosk) =>
  withTenant(db, k.customer.orgId, (tx) =>
    tx
      .selectFrom('visits')
      .select([
        'id',
        'client_id',
        'offline_recorded_at',
        'offline_sent_at',
        'signed_in_at',
        'answers',
      ])
      .execute(),
  );

const blockedOf = (k: Kiosk) =>
  withTenant(db, k.customer.orgId, (tx) =>
    tx.selectFrom('audit_log').select('data').where('action', '=', 'visit.blocked').execute(),
  );

it('200 sign-ins kept with no signal, each sent twice and some at once: 0 lost, 0 doubled', async () => {
  const k = await newKiosk();
  const all = Array.from({ length: 200 }, (_, n) => kept(k, n));
  // In order, in full batches, as the tablet sends them.
  for (let i = 0; i < all.length; i += OFFLINE_BATCH_MAX) {
    const batch = all.slice(i, i + OFFLINE_BATCH_MAX);
    expect(
      (await results(k, batch)).map((r) => ('outcome' in r ? r.outcome : r.error.code)),
    ).toEqual(batch.map(() => 'signed_in'));
  }
  // Every one again, each alone and all at once: a tablet that never heard the answer.
  const again = await Promise.all(all.map((s) => results(k, [s])));
  expect(again.flat().every((r) => 'outcome' in r && r.outcome === 'signed_in')).toBe(true);

  const visits = await visitsOf(k);
  expect(visits).toHaveLength(200);
  expect(new Set(visits.map((v) => v.client_id))).toEqual(new Set(all.map((s) => s.clientId)));
});

it('the same sign-in sent at the same moment is stored once', async () => {
  const k = await newKiosk();
  const one = kept(k, 1);
  const answers = await Promise.all(Array.from({ length: 8 }, () => results(k, [one])));
  expect(new Set(answers.flat().map((r) => JSON.stringify(r))).size).toBe(1);
  expect(await visitsOf(k)).toHaveLength(1);
});

it('a passed screening is stored as passed, with no answer, as online', async () => {
  const k = await newKiosk();
  await results(k, [kept(k, 1)]);
  const [visit] = await visitsOf(k);
  const records = visit?.answers as { key: string; answer: string | null; screening?: string }[];
  const screening = k.type.questions.filter(isScreeningQuestion).map((q) => q.key);
  const stored = records.filter((r) => screening.includes(r.key));
  expect(stored.length).toBeGreaterThan(0);
  for (const r of stored) expect(r).toMatchObject({ answer: null, screening: 'passed' });
});

it('a screening answer sent from the tablet is refused, and nothing is stored', async () => {
  const k = await newKiosk();
  const q = k.type.questions.find(isScreeningQuestion);
  const one = kept(k, 1);
  const [result] = await results(k, [
    { ...one, answers: { ...one.answers, [q?.key ?? '']: 'no' } },
  ]);
  expect(result).toMatchObject({ clientId: one.clientId, error: { code: 'invalid_request' } });
  expect(await visitsOf(k)).toHaveLength(0);
});

it('a refusal is one entry with no answer and no question, however often it is sent', async () => {
  const k = await newKiosk();
  const stopped = kept(k, 1, { screening: 'stopped', signatures: [], answers: {} });
  for (let i = 0; i < 3; i++)
    expect(await results(k, [stopped])).toEqual([
      expect.objectContaining({ clientId: stopped.clientId, outcome: 'stopped' }),
    ]);
  const blocked = await blockedOf(k);
  expect(blocked).toHaveLength(1);
  const data = blocked[0]?.data as Record<string, unknown>;
  expect(data).toMatchObject({ name: 'Ana1 Gate', screening: true, clientId: stopped.clientId });
  expect(data).not.toHaveProperty('question');
  expect(data).not.toHaveProperty('answers');
  expect(await visitsOf(k)).toHaveLength(0);
});

it('a tablet clock an hour off: both its times and the server’s are stored', async () => {
  const k = await newKiosk();
  const hour = 60 * 60_000;
  const now = Date.now();
  // The tablet's clock is an hour behind: it finished "two hours ago" by its
  // clock, an hour ago in truth, and sent "an hour ago", which is now.
  const one = kept(k, 1, {
    recordedAt: new Date(now - 2 * hour).toISOString(),
    sentAt: new Date(now - hour).toISOString(),
  });
  await results(k, [one]);
  const [visit] = await visitsOf(k);
  expect(visit?.offline_recorded_at?.toISOString()).toBe(one.recordedAt);
  expect(visit?.offline_sent_at?.toISOString()).toBe(one.sentAt);
  expect(Math.abs((visit?.signed_in_at.getTime() ?? 0) - now)).toBeLessThan(60_000);
});

describe('older than the tablet keeps one', () => {
  const day = 86_400_000;
  it('is refused by the server’s clock, whatever the tablet’s says', async () => {
    const k = await newKiosk();
    const now = Date.now();
    // Eight days old by the tablet's clock, which is a day fast: seven days old in truth.
    const fast = kept(k, 1, {
      recordedAt: new Date(now - 6.9 * day + day).toISOString(),
      sentAt: new Date(now + day).toISOString(),
    });
    // Seven and a half days old, on a right clock.
    const old = kept(k, 2, {
      recordedAt: new Date(now - 7.5 * day).toISOString(),
      sentAt: new Date(now).toISOString(),
    });
    const [a, b] = await results(k, [fast, old]);
    expect(a).toMatchObject({ outcome: 'signed_in' });
    expect(b).toMatchObject({ error: { code: 'offline_expired' } });
  });
});

it('an agreement re-issued since the tablet loaded it: the revision signed is recorded', async () => {
  const k = await newKiosk();
  const one = kept(k, 1);
  const signed = one.signatures[0]?.revisionId;
  expect(signed).toBeDefined();
  await withTenant(db, k.customer.orgId, async (tx) => {
    const r = await tx
      .selectFrom('agreement_revisions')
      .selectAll()
      .where('id', '=', signed ?? '')
      .executeTakeFirstOrThrow();
    await tx
      .insertInto('agreement_revisions')
      .values({
        org_id: r.org_id,
        agreement_id: r.agreement_id,
        revision: r.revision + 1,
        title: JSON.stringify(r.title),
        body: JSON.stringify({ en: 'New words.', es: 'Palabras nuevas.' }),
      })
      .execute();
  });
  expect(await results(k, [one])).toEqual([expect.objectContaining({ outcome: 'signed_in' })]);
  const rows = await withTenant(db, k.customer.orgId, (tx) =>
    tx.selectFrom('signatures').select('agreement_revision_id').execute(),
  );
  expect(rows.map((r) => r.agreement_revision_id)).toContain(signed);
});

it('a phone’s kept sign-in carries its own pass, and a kiosk’s never does (decision 0094)', async () => {
  const k = await newKiosk();
  // At a QR poster, without the pass the phone made: refused, nothing stored.
  const qr = await results(k, [kept(k, 1)]).then(() =>
    send(k, [kept(k, 2)], k.customer.entryToken),
  );
  expect(qr.status).toBe(200);
  expect(OfflineBatchResponse.parse(qr.body).results).toEqual([
    expect.objectContaining({
      error: expect.objectContaining({ code: 'invalid_request' }) as unknown,
    }),
  ]);
  // At the tablet, with one: refused, nothing stored.
  expect(await results(k, [kept(k, 3, { passToken: 'p'.repeat(32) })])).toEqual([
    expect.objectContaining({
      error: expect.objectContaining({ code: 'invalid_request' }) as unknown,
    }),
  ]);
  expect((await visitsOf(k)).map((v) => v.client_id)).toHaveLength(1);
});

it('the receipts are unique per site, not across sites', async () => {
  const a = await newKiosk();
  const b = await newKiosk();
  const one = kept(a, 1);
  await results(a, [one]);
  // Another site's tablet with the same id (it never happens by chance) is its own.
  const theirs = { ...kept(b, 1), clientId: one.clientId };
  expect(await results(b, [theirs])).toEqual([expect.objectContaining({ outcome: 'signed_in' })]);
  expect(await visitsOf(a)).toHaveLength(1);
  expect(await visitsOf(b)).toHaveLength(1);
});

async function pdfText(data: Buffer | Uint8Array): Promise<string> {
  const pdf = await getDocument({ data: new Uint8Array(data), useSystemFonts: false }).promise;
  let words = '';
  for (let n = 1; n <= pdf.numPages; n++) {
    const content = await (await pdf.getPage(n)).getTextContent();
    words += ` ${content.items.map((i) => ('str' in i ? i.str : '')).join(' ')}`;
  }
  return words.replace(/\s+/g, ' ');
}

it('the packet labels it "recorded offline, received at", with both clocks', async () => {
  const k = await newKiosk();
  const hour = 60 * 60_000;
  // Finished at 9:00 by a tablet clock an hour behind; received about now.
  const recorded = new Date(Date.now() - 3 * hour);
  await results(k, [
    kept(k, 1, {
      recordedAt: recorded.toISOString(),
      sentAt: new Date(Date.now() - hour).toISOString(),
    }),
  ]);
  const records = await withTenant(db, k.customer.orgId, (tx) =>
    loadExport(tx, { from: '2000-01-01', to: '2999-12-31' }, { name: 'Auditor' }),
  );
  const [visit] = records.visits;
  expect(visit?.recordedOfflineAt?.toISOString()).toBe(recorded.toISOString());
  const time = (d: Date, language: 'en' | 'es') =>
    new Intl.DateTimeFormat(language, {
      hour: 'numeric',
      minute: '2-digit',
      timeZone: 'America/Denver',
    }).format(d);
  for (const language of ['en', 'es'] as const) {
    const pdf = await pdfText(await visitsPdf(records, language));
    expect(pdf).toContain(language === 'en' ? 'Recorded offline' : 'Registrado sin conexión');
    expect(pdf).toContain(time(recorded, language));
    expect(pdf).toContain(time(visit?.signedInAt ?? new Date(), language));
    const csv = visitsCsv(records, language);
    expect(csv.split('\r\n')[0]).toContain(
      language === 'en' ? 'Recorded offline' : 'Registrado sin conexión',
    );
  }
});

it('sent with signal, its answer lost, then kept and sent again: one visit', async () => {
  const k = await newKiosk();
  const one = kept(k, 1);
  const online = { ...validSignIn(k.type, 'en', one.person), clientId: one.clientId };
  const first = await app.inject({
    method: 'POST',
    headers: fromOurSite,
    url: `/api/entry/${k.token}/visits`,
    payload: online,
    remoteAddress: nextIp(),
  });
  expect(first.statusCode).toBe(200);
  // The tablet never heard that answer: it kept the sign-in and sends it now.
  expect(await results(k, [one])).toEqual([expect.objectContaining({ outcome: 'signed_in' })]);
  // And the same id online again is refused as received, never stored twice.
  const again = await app.inject({
    method: 'POST',
    headers: fromOurSite,
    url: `/api/entry/${k.token}/visits`,
    payload: online,
    remoteAddress: nextIp(),
  });
  expect(again.statusCode).toBe(409);
  expect(again.json<{ error: { code: string } }>().error.code).toBe('already_received');
  const visits = await visitsOf(k);
  expect(visits).toHaveLength(1);
  // Received with signal: not marked as recorded offline.
  expect(visits[0]?.offline_recorded_at).toBeNull();
});

it('a kept sign-in lands on the day it was received: a day already sealed still verifies', async () => {
  const k = await newKiosk();
  const contractor = k.config.visitorTypes.find((t) => t.documents.includes('insurance'));
  if (!contractor) throw new Error('food_plant has no type that asks for insurance');
  const zone = 'America/Denver';
  const dayIn = (at: Date) => new Intl.DateTimeFormat('en-CA', { timeZone: zone }).format(at);
  // Finished on the tablet a day ago (day D), received now (today).
  const recorded = new Date(Date.now() - 24 * 60 * 60_000);
  const d = dayIn(recorded);
  const today = dayIn(new Date());
  expect(d).not.toBe(today);
  const digest = (day: string) =>
    withTenant(db, k.customer.orgId, async (tx) => {
      const { rows } = await sql<{ digest: string; evidence_rows: number }>`
        SELECT * FROM app.evidence_digest(${k.customer.orgId}::uuid, ${day}::date, ${zone})`.execute(
        tx,
      );
      return rows[0];
    });
  // Day D as the nightly seal would have sealed it.
  const sealed = await digest(d);
  const todayBefore = await digest(today);

  const one = kept({ ...k, type: contractor }, 1, {
    recordedAt: recorded.toISOString(),
    sentAt: new Date().toISOString(),
    documents: [
      {
        kind: 'insurance',
        expiresOn: dayIn(new Date(Date.now() + 200 * 86_400_000)),
        data: Buffer.from('%PDF-1.4\n% a certificate\n').toString('base64'),
      },
    ],
  });
  expect(await results(k, [one])).toEqual([expect.objectContaining({ outcome: 'signed_in' })]);
  const stopped = kept(k, 2, {
    recordedAt: recorded.toISOString(),
    screening: 'stopped',
    signatures: [],
    answers: {},
  });
  expect(await results(k, [stopped])).toEqual([expect.objectContaining({ outcome: 'stopped' })]);

  // D's evidence is exactly what was sealed; the new rows are all today's.
  expect(await digest(d)).toEqual(sealed);
  const todayAfter = await digest(today);
  // The visit's signatures, its document and its document link, and two audit entries.
  expect((todayAfter?.evidence_rows ?? 0) - (todayBefore?.evidence_rows ?? 0)).toBe(
    one.signatures.length + 2 + 2,
  );
});

describe('a site with a safety video (decision 0089)', () => {
  async function withVideo(k: Kiosk): Promise<string> {
    return withTenant(db, k.customer.orgId, async (tx) => {
      const user = await tx
        .insertInto('users')
        .values({
          org_id: k.customer.orgId,
          email: `owner-${randomUUID()}@example.com`,
          name: 'Olga Owner',
          role: 'owner',
        })
        .returning('id')
        .executeTakeFirstOrThrow();
      const row = await tx
        .insertInto('safety_videos')
        .values({
          org_id: k.customer.orgId,
          location_id: k.customer.locationId,
          version: 1,
          content_type: 'video/mp4',
          size_bytes: 4,
          sha256: 'a'.repeat(64),
          data: Buffer.from('test'),
          uploaded_by: user.id,
        })
        .returning('id')
        .executeTakeFirstOrThrow();
      return row.id;
    });
  }
  const watchesOf = (k: Kiosk) =>
    withTenant(db, k.customer.orgId, (tx) =>
      tx.selectFrom('visit_video_watches').select(['visit_id', 'place']).execute(),
    );
  const flagOf = (k: Kiosk) =>
    withTenant(db, k.customer.orgId, (tx) =>
      tx.selectFrom('visits').select('video_not_watched').execute(),
    );

  it('kept with no signal: the visit is kept, marked not watched (offline), and no watch is recorded', async () => {
    const k = await newKiosk();
    await withVideo(k);
    const one = kept(k, 1);
    expect(await results(k, [one])).toEqual([expect.objectContaining({ outcome: 'signed_in' })]);
    expect(await results(k, [one])).toEqual([expect.objectContaining({ outcome: 'signed_in' })]);
    expect(await flagOf(k)).toEqual([{ video_not_watched: 'offline' }]);
    expect(await watchesOf(k)).toEqual([]);
  });

  it('played at the gate before the signal dropped: recorded as a gate watch, not flagged', async () => {
    const k = await newKiosk();
    const video = await withVideo(k);
    await results(k, [{ ...kept(k, 1), safetyVideoWatched: video }]);
    expect(await flagOf(k)).toEqual([{ video_not_watched: null }]);
    expect((await watchesOf(k)).map((w) => w.place)).toEqual(['gate']);
  });

  it('a site with no video: nothing is flagged', async () => {
    const k = await newKiosk();
    await results(k, [kept(k, 1)]);
    expect(await flagOf(k)).toEqual([{ video_not_watched: null }]);
  });
});

// Decision 0090, "The person is already inside": a rule that changed after the
// tablet loaded the form never refuses what the tablet recorded (H2), and a
// late kept sign-in never closes a newer visit (M1).
describe('a rule changed after the tablet loaded the form', () => {
  it('a host turned off since: the visit keeps the host’s id and name, and no email goes out', async () => {
    const k = await newKiosk();
    const host = await withTenant(db, k.customer.orgId, (tx) =>
      tx
        .insertInto('hosts')
        .values({ org_id: k.customer.orgId, name: 'Dana Host', email: 'dana@example.com' })
        .returning(['id'])
        .executeTakeFirstOrThrow(),
    );
    const one = kept(k, 1, { hostId: host.id });
    await withTenant(db, k.customer.orgId, (tx) =>
      tx.updateTable('hosts').set({ active: false }).where('id', '=', host.id).execute(),
    );
    expect(await results(k, [one])).toEqual([expect.objectContaining({ outcome: 'signed_in' })]);
    const stored = await withTenant(db, k.customer.orgId, async (tx) => ({
      visits: await tx.selectFrom('visits').select(['host_id', 'host_name']).execute(),
      emails: await tx.selectFrom('outbound_emails').select('id').execute(),
    }));
    expect(stored.visits).toEqual([{ host_id: host.id, host_name: 'Dana Host' }]);
    expect(stored.emails).toEqual([]);
  });

  it('a document the type no longer asks for: stored with the visit, never refused', async () => {
    const k = await newKiosk();
    const type = k.config.visitorTypes.find((t) => t.documents.includes('insurance'));
    if (!type) throw new Error('food_plant has no type that asks for insurance');
    const file = pdfOf(5000);
    const one = kept({ ...k, type }, 1, {
      documents: [{ kind: 'insurance', expiresOn: day(200), data: file.toString('base64') }],
    });
    await withTenant(db, k.customer.orgId, (tx) =>
      tx.updateTable('visitor_types').set({ documents: [] }).where('id', '=', type.id).execute(),
    );
    expect(await results(k, [one])).toEqual([expect.objectContaining({ outcome: 'signed_in' })]);
    const stored = await withTenant(db, k.customer.orgId, async (tx) => ({
      visits: await tx.selectFrom('visits').select(['id', 'documents_required']).execute(),
      documents: await tx.selectFrom('documents').select(['kind', 'sha256']).execute(),
      links: await tx.selectFrom('visit_documents').select('visit_id').execute(),
    }));
    expect(stored.visits).toEqual([{ id: expect.any(String) as unknown, documents_required: [] }]);
    expect(stored.documents).toEqual([{ kind: 'insurance', sha256: sha256(file) }]);
    expect(stored.links).toEqual([{ visit_id: stored.visits[0]?.id }]);
  });

  it('questions changed since: answers recorded against the questions now, never refused', async () => {
    const k = await newKiosk();
    // The tablet's form had a question the site has since removed, and lacks a
    // required one the site has since added.
    const asOnTablet = kept(k, 1).answers;
    const one = kept(k, 1, { answers: { ...asOnTablet, removed_since: 'An answer' } });
    const added = {
      key: 'added_since',
      type: 'text',
      label: { en: 'Badge number', es: 'Número de gafete' },
      required: true,
      maxLength: 40,
    };
    await withTenant(db, k.customer.orgId, async (tx) => {
      const row = await tx
        .selectFrom('visitor_types')
        .select('questions')
        .where('id', '=', k.type.id)
        .executeTakeFirstOrThrow();
      await tx
        .updateTable('visitor_types')
        .set({ questions: JSON.stringify([...(row.questions as object[]), added]) })
        .where('id', '=', k.type.id)
        .execute();
    });
    // The removed question was never this type's; before, both refused it.
    expect(await results(k, [one])).toEqual([expect.objectContaining({ outcome: 'signed_in' })]);
    const [visit] = await visitsOf(k);
    const answers = visit?.answers as { key: string; answer: string | null }[];
    expect(answers.find((a) => a.key === 'added_since')).toMatchObject({ answer: null });
    expect(answers.find((a) => a.key === 'removed_since')).toBeUndefined();
    // Every other answer as the tablet recorded it.
    for (const [key, answer] of Object.entries(asOnTablet))
      expect(answers.find((a) => a.key === key)).toMatchObject({ answer });
  });
});

it('a kept sign-in recorded at 6:00 arriving at 10:00 never closes a visit signed in online at 9:00', async () => {
  const k = await newKiosk();
  // Online at "9:00": the same person, signed in with signal.
  const online = await app.inject({
    method: 'POST',
    headers: fromOurSite,
    url: `/api/entry/${k.token}/visits`,
    payload: { ...validSignIn(k.type, 'en', { firstName: 'Ana1', lastName: 'Gate' }) },
    remoteAddress: nextIp(),
  });
  expect(online.statusCode).toBe(200);
  // Kept on the tablet since "6:00", three hours before, and received now.
  const early = kept(k, 1, { recordedAt: new Date(Date.now() - 3 * 3600_000).toISOString() });
  expect(await results(k, [early])).toEqual([expect.objectContaining({ outcome: 'signed_in' })]);
  const open = () =>
    withTenant(db, k.customer.orgId, (tx) =>
      tx
        .selectFrom('visits')
        .select(['client_id', 'signed_out_method'])
        .orderBy('signed_in_at')
        .execute(),
    );
  // The online visit stays open; the late one is the one replaced.
  expect(await open()).toEqual([
    { client_id: null, signed_out_method: null },
    { client_id: early.clientId, signed_out_method: 'replaced' },
  ]);
  // One kept after the online visit began still replaces it, as before.
  const later = kept(k, 1, { recordedAt: new Date().toISOString() });
  expect(await results(k, [later])).toEqual([expect.objectContaining({ outcome: 'signed_in' })]);
  expect(await open()).toEqual([
    { client_id: null, signed_out_method: 'replaced' },
    { client_id: early.clientId, signed_out_method: 'replaced' },
    { client_id: later.clientId, signed_out_method: null },
  ]);
});

it('two kept sign-ins of one person arriving newest first: the newer stays open', async () => {
  // A kept visit's signed_in_at is when it was received; which one is newer
  // is when each was recorded, on the server's clock.
  const k = await newKiosk();
  const newer = kept(k, 1, { recordedAt: new Date(Date.now() - 3600_000).toISOString() });
  const older = kept(k, 1, { recordedAt: new Date(Date.now() - 2 * 3600_000).toISOString() });
  expect(await results(k, [newer])).toEqual([expect.objectContaining({ outcome: 'signed_in' })]);
  expect(await results(k, [older])).toEqual([expect.objectContaining({ outcome: 'signed_in' })]);
  const rows = await withTenant(db, k.customer.orgId, (tx) =>
    tx.selectFrom('visits').select(['client_id', 'signed_out_method']).execute(),
  );
  expect(rows).toEqual(
    expect.arrayContaining([
      { client_id: newer.clientId, signed_out_method: null },
      { client_id: older.clientId, signed_out_method: 'replaced' },
    ]),
  );
});
