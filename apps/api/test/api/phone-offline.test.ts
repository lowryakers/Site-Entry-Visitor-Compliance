// A second visit and a sign-out with no signal on a visitor's own phone
// (decision 0094). The phone makes the sign-in's id and its pass together, so
// a sign-in sent now or kept and sent later is one visit with one pass; a
// sign-out kept on the phone closes the visit when it arrives, with the
// phone's clock beside the server's, and changes nothing when sent again.
import { randomBytes, randomUUID } from 'node:crypto';
import {
  EntryConfig,
  isScreeningQuestion,
  OfflineBatchResponse,
  VisitPass,
  type EntryVisitorType,
  type OfflineSignInRequest,
  type Pack,
} from '@app/shared';
import type { FastifyInstance } from 'fastify';
import { getDocument } from 'pdfjs-dist/legacy/build/pdf.mjs';
import { afterAll, beforeAll, expect, it } from 'vitest';
import type { Database } from '../../src/db/database.ts';
import { withTenant } from '../../src/db/tenant.ts';
import { createCustomer, type CreatedCustomer } from '../../src/domain/setup.ts';
import { visitsCsv } from '../../src/exports/csv.ts';
import { visitsPdf } from '../../src/exports/pdf.ts';
import { loadExport } from '../../src/exports/records.ts';
import { loadPacks } from '../../src/packs/catalog.ts';
import { buildServer } from '../../src/server.ts';
import { runtimeDatabase } from '../support/db.ts';
import { fromOurSite } from '../support/http.ts';
import { answersFor, validSignIn } from '../support/sign-in.ts';

const pack = loadPacks().get('food_plant') as Pack;
const HOUR = 60 * 60_000;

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
const nextIp = () => `10.19.${Math.floor(++ip / 250)}.${ip % 250}`;

interface Site {
  customer: CreatedCustomer;
  /** The QR poster: a visitor's own phone. */
  token: string;
  type: EntryVisitorType;
}

async function newSite(): Promise<Site> {
  const customer = await createCustomer(db, {
    organizationName: 'Acme Foods',
    locationName: 'Plant 1',
    timezone: 'America/Denver',
    pack,
  });
  const res = await app.inject({
    method: 'GET',
    url: `/api/entry/${customer.entryToken}`,
    remoteAddress: nextIp(),
  });
  const config = EntryConfig.parse(res.json());
  const type = config.visitorTypes.find((t) => t.questions.some(isScreeningQuestion));
  if (!type) throw new Error('food_plant has no screening question');
  return { customer, token: customer.entryToken, type };
}

/** The phone's own pass, as the phone makes it: 24 random bytes. */
const newPass = () => randomBytes(24).toString('base64url');

/** What the phone keeps for one sign-in: its id and pass, and no screening answer. */
function kept(s: Site, over: Partial<OfflineSignInRequest> = {}): OfflineSignInRequest {
  const online = validSignIn(s.type, 'en', { firstName: 'Ana', lastName: 'Phone' });
  const screening = new Set(s.type.questions.filter(isScreeningQuestion).map((q) => q.key));
  return {
    visitorTypeId: online.visitorTypeId,
    language: 'en',
    person: online.person,
    answers: Object.fromEntries(
      Object.entries(answersFor(s.type)).filter(([key]) => !screening.has(key)),
    ),
    signatures: online.signatures,
    clientId: randomUUID(),
    passToken: newPass(),
    recordedAt: new Date(Date.now() - HOUR).toISOString(),
    sentAt: new Date().toISOString(),
    screening: 'passed',
    ...over,
  };
}

async function post(url: string, payload: unknown) {
  const res = await app.inject({
    method: 'POST',
    headers: fromOurSite,
    url,
    payload: payload as object,
    remoteAddress: nextIp(),
  });
  return { status: res.statusCode, body: res.json<unknown>() };
}

const sendSignIns = async (s: Site, signIns: OfflineSignInRequest[]) => {
  const res = await post(`/api/entry/${s.token}/offline-visits`, { signIns });
  expect(res.status).toBe(200);
  return OfflineBatchResponse.parse(res.body).results;
};

const sendSignOut = (s: Site, passToken: string, recordedAt: Date, sentAt = new Date()) =>
  post(`/api/entry/${s.token}/passes/${passToken}/offline-sign-out`, {
    recordedAt: recordedAt.toISOString(),
    sentAt: sentAt.toISOString(),
  });

const pass = async (s: Site, passToken: string) => {
  const res = await app.inject({
    method: 'GET',
    url: `/api/entry/${s.token}/passes/${passToken}`,
    remoteAddress: nextIp(),
  });
  return { status: res.statusCode, body: res.json<unknown>() };
};

const visitsOf = (s: Site) =>
  withTenant(db, s.customer.orgId, (tx) =>
    tx
      .selectFrom('visits')
      .select([
        'id',
        'signed_in_at',
        'signed_out_at',
        'signed_out_method',
        'offline_recorded_at',
        'offline_signed_out_at',
      ])
      .execute(),
  );

const signOutEntries = (s: Site) =>
  withTenant(db, s.customer.orgId, (tx) =>
    tx.selectFrom('audit_log').select('data').where('action', '=', 'visit.signed_out').execute(),
  );

it('a sign-in kept on a phone is stored once, however often it is sent, and its own pass shows it', async () => {
  const s = await newSite();
  const one = kept(s);
  // Sent, sent again, and twice at the same moment.
  await sendSignIns(s, [one]);
  await sendSignIns(s, [one]);
  await Promise.all([sendSignIns(s, [one]), sendSignIns(s, [one])]);
  const visits = await visitsOf(s);
  expect(visits).toHaveLength(1);
  expect(visits[0]?.offline_recorded_at?.toISOString()).toBe(one.recordedAt);
  // The pass the phone made is the visit's pass.
  const shown = await pass(s, one.passToken ?? '');
  expect(shown.status).toBe(200);
  expect(VisitPass.parse(shown.body)).toMatchObject({
    visitorName: 'Ana Phone',
    signedOutAt: null,
  });
});

it('sent with signal, its answer lost, then kept and sent: one visit with the phone’s pass', async () => {
  const s = await newSite();
  const one = kept(s);
  const online = {
    ...validSignIn(s.type, 'en', one.person),
    clientId: one.clientId,
    passToken: one.passToken,
  };
  const first = await post(`/api/entry/${s.token}/visits`, online);
  expect(first.status).toBe(200);
  expect(first.body).toMatchObject({ outcome: 'signed_in', passToken: one.passToken });
  expect(await sendSignIns(s, [one])).toEqual([
    expect.objectContaining({ clientId: one.clientId, outcome: 'signed_in' }),
  ]);
  expect(await visitsOf(s)).toHaveLength(1);
  expect((await pass(s, one.passToken ?? '')).status).toBe(200);
});

it('a pass needs its sign-in id, and one pass is never two visits', async () => {
  const s = await newSite();
  const { passToken } = kept(s);
  // Online, a pass without the id that makes the two paths one: refused.
  const alone = await post(`/api/entry/${s.token}/visits`, {
    ...validSignIn(s.type, 'en'),
    passToken,
  });
  expect(alone.status).toBe(400);
  // A pass another visit already has (never by chance): refused, nothing stored.
  await sendSignIns(s, [kept(s, { passToken })]);
  const again = await sendSignIns(s, [kept(s, { passToken })]);
  expect(again).toEqual([
    expect.objectContaining({
      error: expect.objectContaining({ code: 'invalid_request' }) as unknown,
    }),
  ]);
  const online = await post(`/api/entry/${s.token}/visits`, {
    ...validSignIn(s.type, 'en'),
    clientId: randomUUID(),
    passToken,
  });
  expect(online.status).toBe(400);
  expect(await visitsOf(s)).toHaveLength(1);
});

it('a screening answer kept on a phone is refused, and nothing is stored', async () => {
  const s = await newSite();
  const res = await sendSignIns(s, [kept(s, { answers: answersFor(s.type) })]);
  expect(res).toEqual([
    expect.objectContaining({
      error: expect.objectContaining({ code: 'invalid_request' }) as unknown,
    }),
  ]);
  expect(await visitsOf(s)).toHaveLength(0);
});

it('a kept sign-out closes the visit when it arrives, with the phone’s time beside it, once', async () => {
  const s = await newSite();
  const one = kept(s);
  await sendSignIns(s, [one]);
  const passToken = one.passToken ?? '';
  // Tapped 20 minutes ago by a phone clock 5 minutes fast; sent now.
  const tapped = new Date(Date.now() - 15 * 60_000);
  const sent = new Date(Date.now() + 5 * 60_000);
  const before = Date.now();
  const res = await sendSignOut(s, passToken, tapped, sent);
  expect(res.status).toBe(200);
  expect(VisitPass.parse(res.body).signedOutAt).not.toBeNull();
  const [visit] = await visitsOf(s);
  expect(visit?.signed_out_method).toBe('self');
  // Closed on the server's clock, the phone's time kept as it said.
  expect(visit?.signed_out_at?.getTime()).toBeGreaterThanOrEqual(before - 1000);
  expect(visit?.offline_signed_out_at?.toISOString()).toBe(tapped.toISOString());
  // Sent again, and twice at once: nothing changes, one entry.
  const closedAt = visit?.signed_out_at?.toISOString();
  const again = [
    await sendSignOut(s, passToken, tapped, sent),
    ...(await Promise.all([sendSignOut(s, passToken, tapped), sendSignOut(s, passToken, tapped)])),
  ];
  expect(again.map((r) => r.status)).toEqual([200, 200, 200]);
  const [after] = await visitsOf(s);
  expect(after?.signed_out_at?.toISOString()).toBe(closedAt);
  const entries = await signOutEntries(s);
  expect(entries).toHaveLength(1);
  expect(entries[0]?.data).toMatchObject({
    method: 'self',
    offline: { recordedAt: tapped.toISOString(), sentAt: sent.toISOString() },
  });
});

it('a kept sign-out before its sign-in has arrived: 410, and nothing changes', async () => {
  const s = await newSite();
  const one = kept(s);
  const res = await sendSignOut(s, one.passToken ?? '', new Date());
  // No such pass yet: the answer an ended pass gets (decision 0130).
  expect(res.status).toBe(410);
  // Then the sign-in, then the sign-out again: in that order, it closes.
  await sendSignIns(s, [one]);
  expect((await sendSignOut(s, one.passToken ?? '', new Date())).status).toBe(200);
  expect((await visitsOf(s))[0]?.offline_signed_out_at).not.toBeNull();
});

it('a visit staff already closed keeps its own sign-out; a late kept one changes nothing', async () => {
  const s = await newSite();
  const one = kept(s);
  await sendSignIns(s, [one]);
  // A newer sign-in of the same person on this phone closes the first as "replaced".
  await sendSignIns(s, [kept(s, { recordedAt: new Date(Date.now() - 30 * 60_000).toISOString() })]);
  expect((await sendSignOut(s, one.passToken ?? '', new Date())).status).toBe(200);
  const first = (await visitsOf(s)).find((v) => v.signed_out_method === 'replaced');
  expect(first?.offline_signed_out_at).toBeNull();
  expect(await signOutEntries(s)).toHaveLength(0);
});

it('a kept sign-out older than the phone keeps one is refused by the server’s clock', async () => {
  const s = await newSite();
  const one = kept(s, { recordedAt: new Date(Date.now() - 2 * HOUR).toISOString() });
  await sendSignIns(s, [one]);
  const old = await sendSignOut(s, one.passToken ?? '', new Date(Date.now() - 7.5 * 24 * HOUR));
  expect(old.status).toBe(410);
  expect(old.body).toMatchObject({ error: { code: 'offline_expired' } });
  // Sent before it was made: refused.
  const ahead = await sendSignOut(
    s,
    one.passToken ?? '',
    new Date(Date.now() + HOUR),
    new Date(Date.now()),
  );
  expect(ahead.status).toBe(400);
  expect((await visitsOf(s))[0]?.signed_out_at).toBeNull();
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

it('the packet and the spreadsheet show a kept sign-out with both clocks, EN and ES', async () => {
  const s = await newSite();
  const one = kept(s);
  await sendSignIns(s, [one]);
  const tapped = new Date(Date.now() - 40 * 60_000);
  await sendSignOut(s, one.passToken ?? '', tapped);
  const records = await withTenant(db, s.customer.orgId, (tx) =>
    loadExport(tx, { from: '2000-01-01', to: '2999-12-31' }, { name: 'Auditor' }),
  );
  const [visit] = records.visits;
  expect(visit?.signedOutOfflineAt?.toISOString()).toBe(tapped.toISOString());
  const time = (d: Date, language: 'en' | 'es') =>
    new Intl.DateTimeFormat(language, {
      hour: 'numeric',
      minute: '2-digit',
      timeZone: 'America/Denver',
    }).format(d);
  for (const language of ['en', 'es'] as const) {
    const pdf = await pdfText(await visitsPdf(records, language));
    expect(pdf).toContain(
      language === 'en' ? 'Signed out offline' : 'Salida registrada sin conexión',
    );
    expect(pdf).toContain(time(tapped, language));
    expect(pdf).toContain(time(visit?.signedOutAt ?? new Date(), language));
    const [head = '', row = ''] = visitsCsv(records, language)
      .replace(/^\uFEFF/, '')
      .split('\r\n');
    expect(head).toContain(
      language === 'en' ? 'Signed out offline' : 'Salida registrada sin conexión',
    );
    // The cell under that header is the phone's time.
    const cells = (line: string) =>
      [...line.matchAll(/("(?:[^"]|"")*"|[^,]*)(?:,|$)/g)].map((m) => m[1] ?? '');
    const at = cells(head).findIndex((h) =>
      h.startsWith(language === 'en' ? 'Signed out offline' : 'Salida registrada'),
    );
    expect(cells(row)[at]).toMatch(/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}/);
  }
});
