// The audit packet's cover counts, its roll calls and their spreadsheet, and
// the public sample packet (decision 0070).
import { SignInResponse, type EntryConfig, type Language, type Pack } from '@app/shared';
import { randomUUID } from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import { getDocument } from 'pdfjs-dist/legacy/build/pdf.mjs';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Database } from '../../src/db/database.ts';
import { DEMO_PACK, DEMO_SITE } from '../../src/domain/demo.ts';
import { ROLL_CALL_COLUMNS, rollCallsCsv, visitsCsv } from '../../src/exports/csv.ts';
import { translator } from '../../src/exports/labels.ts';
import { visitsPdf } from '../../src/exports/pdf.ts';
import { sampleRecords, SAMPLE_STAFF } from '../../src/exports/sample.ts';
import { loadPacks } from '../../src/packs/catalog.ts';
import { SAMPLE_PACKET_PATHS } from '../../src/site/registry.ts';
import { buildServer } from '../../src/server.ts';
import { nextIp, signUpAndSignIn, staffMemberOf, type SignedUp } from '../support/accounts.ts';
import { runtimeDatabase } from '../support/db.ts';
import { fromOurSite } from '../support/http.ts';
import { closeOutbox } from '../support/outbox.ts';
import { typeByKey, validSignIn } from '../support/sign-in.ts';

let db: Database;
let app: FastifyInstance;
let packs: ReadonlyMap<string, Pack>;
beforeAll(async () => {
  db = runtimeDatabase();
  app = await buildServer({ db, logLevel: 'silent', allowDraftPacks: true });
  packs = loadPacks();
});
afterAll(async () => {
  await app.close();
  await db.destroy();
  await closeOutbox();
});

const siteDay = (offsetDays = 0) =>
  new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Denver' }).format(
    new Date(Date.now() + offsetDays * 86_400_000),
  );
const range = () => ({ from: siteDay(-1), to: siteDay(1) });

async function entryConfig(site: SignedUp): Promise<EntryConfig> {
  return (
    await app.inject({ method: 'GET', url: `/api/entry/${site.entryToken}` })
  ).json<EntryConfig>();
}

/** A check-in at the door; returns the outcome. */
async function checkIn(
  site: SignedUp,
  type: string,
  person: { firstName: string; lastName: string; company?: string },
  answers: Record<string, string> = {},
): Promise<'signed_in' | 'blocked'> {
  const request = validSignIn(typeByKey(await entryConfig(site), type), 'en', person);
  Object.assign(request.answers, answers);
  const res = await app.inject({
    method: 'POST',
    url: `/api/entry/${site.entryToken}/visits`,
    headers: fromOurSite,
    remoteAddress: nextIp(),
    payload: request,
  });
  if (res.statusCode !== 200) throw new Error(res.body);
  return SignInResponse.parse(res.json()).outcome;
}

const staff = (cookie: string, method: 'GET' | 'POST', url: string, payload?: object) =>
  app.inject({ method, url, headers: { ...fromOurSite, cookie }, ...(payload ? { payload } : {}) });

/** Starts a roll call, marks the first person on it, and finishes it. */
async function heldRollCall(site: SignedUp): Promise<void> {
  const started = (await staff(site.cookie, 'POST', '/api/staff/roll-calls')).json<{
    id: string;
    people: { visitId: string }[];
  }>();
  const firstPerson = started.people[0];
  if (firstPerson)
    await staff(site.cookie, 'POST', `/api/staff/roll-calls/${started.id}/marks`, {
      visitId: firstPerson.visitId,
      accounted: true,
    });
  await staff(site.cookie, 'POST', `/api/staff/roll-calls/${started.id}/finish`);
}

const exportOf = (
  site: { cookie: string },
  file: 'visits.csv' | 'visits.pdf' | 'roll-calls.csv',
  query: Record<string, string> = range(),
) =>
  app.inject({
    method: 'GET',
    url: `/api/staff/exports/${file}?${new URLSearchParams(query).toString()}`,
    headers: { cookie: site.cookie },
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

const csvLines = (body: string) => body.slice(1).trimEnd().split('\r\n');

describe('roll calls in the audit packet', () => {
  it('shows a roll call held in the range: when, who started it, n of total, who marked whom and when', async () => {
    const site = await signUpAndSignIn(app, 'Drill Foods');
    const other = await signUpAndSignIn(app, 'Other Drill Site');
    await checkIn(site, 'guest', { firstName: 'Ana', lastName: 'Marked' });
    await checkIn(site, 'guest', { firstName: 'Bo', lastName: 'Unmarked' });
    await checkIn(other, 'guest', { firstName: 'Elsewhere', lastName: 'Person' });
    await heldRollCall(site);
    await heldRollCall(other);

    const text = await pdfText((await exportOf(site, 'visits.pdf')).rawPayload);
    expect(text).toContain('Roll calls held: 1');
    expect(text).toMatch(/Roll call started .+ by Sam Lee/);
    expect(text).toContain('1 of 2 accounted for');
    expect(text).toMatch(/Finished .+ by Sam Lee/);
    expect(text).toMatch(/Ana Marked · Guest — Accounted for .+ by Sam Lee/);
    expect(text).toMatch(/Bo Unmarked · Guest — Not marked accounted for/);
    // Never another site's roll call.
    expect(text).not.toContain('Elsewhere');
  });

  it('shows no roll-call section when none was held, and says so on the cover', async () => {
    const site = await signUpAndSignIn(app, 'Quiet Foods');
    await checkIn(site, 'guest', { firstName: 'Ana', lastName: 'Ruiz' });
    const text = await pdfText((await exportOf(site, 'visits.pdf')).rawPayload);
    expect(text).toContain('Roll calls held: 0');
    expect(text).not.toMatch(/Roll calls(?! held)/);
    expect(text).not.toContain('Roll call started');
  });

  it("counts two wardens' starts that joined into one as one roll call (decision 0071)", async () => {
    const site = await signUpAndSignIn(app, 'Joined Foods');
    await checkIn(site, 'guest', { firstName: 'Ana', lastName: 'Marked' });
    await checkIn(site, 'guest', { firstName: 'Bo', lastName: 'Unmarked' });
    const warden = await staffMemberOf(db, site);
    // One warden starts with signal; another's phone, back from no signal,
    // started a moment earlier: the running one joins into the earlier one.
    const online = (
      await staff(warden, 'POST', '/api/staff/roll-calls', { id: randomUUID() })
    ).json<{ id: string }>();
    const joined = (
      await staff(site.cookie, 'POST', '/api/staff/roll-calls', {
        id: randomUUID(),
        startedAt: new Date(Date.now() - 1000).toISOString(),
      })
    ).json<{ id: string; people: { visitId: string }[] }>();
    expect(joined.id).not.toBe(online.id);
    await staff(site.cookie, 'POST', `/api/staff/roll-calls/${joined.id}/marks`, {
      visitId: joined.people[0]?.visitId,
      accounted: true,
    });
    await staff(site.cookie, 'POST', `/api/staff/roll-calls/${joined.id}/finish`);

    const text = await pdfText((await exportOf(site, 'visits.pdf')).rawPayload);
    expect(text).toContain('Roll calls held: 1');
    expect(text.match(/Roll call started/g)).toHaveLength(1);
    expect(text).toContain('1 of 2 accounted for');
    const rows = csvLines((await exportOf(site, 'roll-calls.csv')).body)
      .slice(1)
      .map((l) => l.split(','));
    expect(rows).toHaveLength(2);
    expect(new Set(rows.map((r) => r[13]))).toEqual(new Set([joined.id]));
  });

  it('leaves out a roll call outside the dates asked for', async () => {
    const site = await signUpAndSignIn(app);
    await checkIn(site, 'guest', { firstName: 'Ana', lastName: 'Ruiz' });
    await heldRollCall(site);
    const past = { from: siteDay(-30), to: siteDay(-2) };
    const text = await pdfText((await exportOf(site, 'visits.pdf', past)).rawPayload);
    expect(text).toContain('Roll calls held: 0');
    expect(csvLines((await exportOf(site, 'roll-calls.csv', past)).body)).toHaveLength(1);
  });
});

describe('the cover', () => {
  it('counts visits by type, certificates missing at sign-in, refusals (a number, never who or why) and roll calls', async () => {
    const site = await signUpAndSignIn(app, 'Cover Foods');
    await checkIn(site, 'guest', { firstName: 'Ana', lastName: 'Ruiz' });
    await checkIn(site, 'guest', { firstName: 'Bo', lastName: 'Diaz' });
    // The starter pack asks a contractor for insurance; none is given here.
    await checkIn(site, 'contractor', { firstName: 'Cy', lastName: 'Okafor' });
    expect(
      await checkIn(
        site,
        'guest',
        { firstName: 'Refused', lastName: 'Visitorname' },
        { illness: 'yes' },
      ),
    ).toBe('blocked');
    await heldRollCall(site);

    const text = await pdfText((await exportOf(site, 'visits.pdf')).rawPayload);
    // The cover is page one; the visits begin on page two.
    const cover = text.slice(0, text.indexOf('Page 1 of'));
    expect(cover).toContain('3 visits');
    expect(cover).toContain('Visits by visitor type Guest: 2 Contractor: 1');
    expect(cover).toContain('Certificates missing or expired at sign-in: 1');
    expect(cover).toContain('Sign-ins refused: 1');
    expect(cover).toContain('Roll calls held: 1');
    expect(cover).not.toContain('Ana Ruiz');
    expect(text).not.toContain('Visitorname');
  });

  it('is in Spanish when asked', async () => {
    const site = await signUpAndSignIn(app);
    await checkIn(site, 'guest', { firstName: 'Ana', lastName: 'Ruiz' });
    const text = await pdfText(
      (await exportOf(site, 'visits.pdf', { ...range(), language: 'es' })).rawPayload,
    );
    expect(text).toContain('Resumen');
    expect(text).toContain('Visitas por tipo de visitante');
    expect(text).toContain('Registros rechazados: 0');
    expect(text).toContain('Pases de lista realizados: 0');
  });
});

describe('the roll calls spreadsheet', () => {
  it('has these columns, one row per person per roll call, never another site', async () => {
    const site = await signUpAndSignIn(app, 'Sheet Foods');
    const other = await signUpAndSignIn(app);
    await checkIn(site, 'guest', { firstName: 'Ana', lastName: 'Marked', company: 'Ruiz HVAC' });
    await checkIn(site, 'guest', { firstName: 'Bo', lastName: 'Unmarked' });
    await checkIn(other, 'guest', { firstName: 'Elsewhere', lastName: 'Person' });
    await heldRollCall(site);
    await heldRollCall(other);

    const res = await exportOf(site, 'roll-calls.csv');
    expect(res.statusCode).toBe(200);
    expect(res.headers['content-type']).toBe('text/csv; charset=utf-8');
    expect(res.headers['content-disposition']).toMatch(
      /^attachment; filename="roll-calls-\d{4}-\d{2}-\d{2}-to-\d{4}-\d{2}-\d{2}\.csv"$/,
    );
    expect(res.body.startsWith('﻿')).toBe(true);
    const lines = csvLines(res.body);
    expect(lines[0]).toBe(
      'Roll call started,Started by,Finished,Finished by,Accounted for,On the list,Time zone,' +
        'First name,Last name,Company,Visitor type,Marked accounted for,Marked by,Roll call,Visit record',
    );
    expect(lines).toHaveLength(3);
    const time = /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}$/;
    const rows = lines.slice(1).map((l) => l.split(','));
    const marked = rows.find((r) => r[8] === 'Marked') ?? [];
    const unmarked = rows.find((r) => r[8] === 'Unmarked') ?? [];
    expect(marked[0]).toMatch(time);
    expect(marked.slice(1, 13)).toEqual([
      'Sam Lee',
      marked[2],
      'Sam Lee',
      '1',
      '2',
      'America/Denver',
      'Ana',
      'Marked',
      'Ruiz HVAC',
      'Guest',
      marked[11],
      'Sam Lee',
    ]);
    expect(marked[2]).toMatch(time);
    expect(marked[11]).toMatch(time);
    expect(unmarked.slice(11, 13)).toEqual(['', '']);
    expect(marked[13]).toMatch(/^[0-9a-f-]{36}$/);
    expect(marked[14]).toMatch(/^[0-9a-f-]{36}$/);
    expect(res.body).not.toContain('Elsewhere');
  });

  it('keeps a roll call with nobody on site as one row', async () => {
    const site = await signUpAndSignIn(app);
    await heldRollCall(site);
    const lines = csvLines((await exportOf(site, 'roll-calls.csv')).body);
    expect(lines).toHaveLength(2);
    expect(lines[1]?.split(',').slice(4, 9)).toEqual(['0', '0', 'America/Denver', '', '']);
  });

  it('has a Spanish heading for every column', () => {
    const en = translator('en');
    const es = translator('es');
    for (const c of ROLL_CALL_COLUMNS) {
      expect(es(c), c).not.toBe('');
      expect(es(c), c).not.toBe(en(c));
    }
  });
});

describe('screening answers', () => {
  it('never appear in the packet or either spreadsheet: a refusal is a count, a pass is "passed"', async () => {
    const site = await signUpAndSignIn(app, 'Screen Foods');
    const config = await entryConfig(site);
    const screening = config.visitorTypes.flatMap((t) =>
      t.questions.filter((q) => q.type === 'yes_no' && q.allowedAnswer !== undefined),
    );
    expect(screening.length).toBeGreaterThan(0);
    await checkIn(site, 'guest', { firstName: 'Passed', lastName: 'Screening' });
    await checkIn(
      site,
      'guest',
      { firstName: 'Stopped', lastName: 'Atthedoor' },
      { illness: 'yes' },
    );
    await heldRollCall(site);

    const pdf = await pdfText((await exportOf(site, 'visits.pdf')).rawPayload);
    const csv = (await exportOf(site, 'visits.csv')).body;
    const rolls = (await exportOf(site, 'roll-calls.csv')).body;
    for (const q of screening) {
      const label = q.label.en;
      // The question is shown with its result, never with a yes or a no.
      expect(csv).toContain(`${label}: Passed screening`);
      expect(csv).not.toMatch(new RegExp(`${escape(label)}: (Yes|No)`));
      expect(pdf).toContain(`${label} Passed screening`);
      expect(pdf).not.toMatch(new RegExp(`${escape(label)} (Yes|No)`));
      expect(rolls).not.toContain(label);
    }
    for (const file of [pdf, csv, rolls]) expect(file).not.toContain('Atthedoor');
  });

  it('are never printed even if a record carried one: the result is printed, not the answer', async () => {
    const records = sampleRecords(demoPack());
    const SECRET = 'SCREENING-ANSWER-TEXT';
    for (const v of records.visits) for (const a of v.answers) if (a.screening) a.answer = SECRET;
    expect(records.visits.some((v) => v.answers.some((a) => a.answer === SECRET))).toBe(true);
    for (const language of ['en', 'es'] as const) {
      expect(await pdfText(await visitsPdf(records, language))).not.toContain(SECRET);
      expect(visitsCsv(records, language)).not.toContain(SECRET);
      expect(rollCallsCsv(records, language)).not.toContain(SECRET);
    }
  });
});

describe('who may export', () => {
  it('every export is for owners and admins, not other staff, the roll calls included', async () => {
    const site = await signUpAndSignIn(app);
    const staffCookie = await staffMemberOf(db, site);
    const exports = app.routeTable.filter(
      (r) => r.method === 'GET' && r.url.startsWith('/api/staff/exports/'),
    );
    expect(exports.map((r) => r.url)).toContain('/api/staff/exports/roll-calls.csv');
    for (const r of exports) {
      const url = `${r.url}?${new URLSearchParams(range()).toString()}`;
      expect((await staff(staffCookie, 'GET', url)).statusCode, r.url).toBe(403);
      expect((await app.inject({ method: 'GET', url })).statusCode, r.url).toBe(401);
    }
  });
});

const demoPack = (): Pack => {
  const pack = packs.get(DEMO_PACK);
  if (!pack) throw new Error('no demo pack');
  return pack;
};
const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

describe('the public sample packet', () => {
  const sample = (language: Language) =>
    app.inject({ method: 'GET', url: SAMPLE_PACKET_PATHS[language], remoteAddress: nextIp() });

  it('is a PDF at a stable address, in English and Spanish, kept out of search and rate-limited', async () => {
    for (const language of ['en', 'es'] as const) {
      const res = await sample(language);
      expect(res.statusCode).toBe(200);
      expect(res.headers['content-type']).toBe('application/pdf');
      expect(res.headers['x-robots-tag']).toBe('noindex');
      expect(res.headers['content-disposition']).toMatch(/^inline; filename="entrisa-sample-/);
      expect(res.rawPayload.subarray(0, 5).toString()).toBe('%PDF-');
    }
    for (const path of Object.values(SAMPLE_PACKET_PATHS)) {
      const route = app.routeTable.find((r) => r.method === 'GET' && r.url === path);
      expect(route, path).toMatchObject({ access: 'public', rateLimited: true });
    }
  });

  it('shows every part of a real packet, and says it is a sample', async () => {
    const en = await pdfText((await sample('en')).rawPayload);
    expect(en).toContain('Sample packet.');
    expect(en).toContain(DEMO_SITE.organizationName);
    expect(en).toContain('Visits from 2026-11-16 to 2026-11-20');
    expect(en).toContain('Certificates missing or expired at sign-in: 2');
    expect(en).toContain('Sign-ins refused: 2');
    expect(en).toContain('Roll calls held: 1');
    expect(en).toContain('3 of 3 accounted for');
    expect(en).toContain('Agreement wording');
    expect(en).toContain('Passed screening');
    const es = await pdfText((await sample('es')).rawPayload);
    expect(es).toContain('Paquete de muestra.');
    expect(es).toContain('Pases de lista');
  });

  it('holds no real customer data: built from the pack alone, and blind to every site in the database', async () => {
    // A real site with a visit and a roll call, today.
    const site = await signUpAndSignIn(app, 'Realcustomer Foods');
    await checkIn(site, 'guest', { firstName: 'Realperson', lastName: 'Realname' });
    await heldRollCall(site);

    const files = [(await sample('en')).rawPayload, (await sample('es')).rawPayload];
    for (const file of files) {
      const text = await pdfText(file);
      for (const real of ['Realcustomer', 'Realperson', 'Realname', 'Sam Lee', '@example.com'])
        expect(text).not.toContain(real);
    }

    // The records come from the pack and fixed values: the builder is given no
    // database, and every contact is reserved for examples.
    const records = sampleRecords(demoPack());
    expect(records.organizationName).toBe(DEMO_SITE.organizationName);
    expect(records.visits.length).toBeGreaterThan(5);
    for (const v of records.visits) {
      expect(v.email).toMatch(/^[a-z.]+@example\.invalid$/);
      expect(v.phone).toMatch(/^\(555\) 010-01\d\d$/);
      expect(v.id).toMatch(/^00000000-0000-4000-8000-\d{12}$/);
      expect(v.hostName).toBe(DEMO_SITE.host.name);
      expect(
        v.signedOutBy === null || Object.values(SAMPLE_STAFF).includes(v.signedOutBy as never),
      ).toBe(true);
    }
    for (const c of records.rollCalls)
      for (const name of [c.startedBy, c.finishedBy, ...c.people.map((p) => p.accountedBy)])
        expect(Object.values(SAMPLE_STAFF)).toContain(name);
    // The same every time: never empty, never random.
    expect(JSON.stringify(sampleRecords(demoPack()))).toBe(JSON.stringify(records));
  });
});
